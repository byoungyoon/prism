// The PPTX editor: a tool bar on top, slide and element layers on the left, the board in the
// middle and properties on the right. It edits the Deck it is given and reports each change through
// onChange; reading and saving the file is the parent's job. The parent may swap in a new Deck (a
// reload): the slide and selection state stays here, so the view does not jump.
import { useEffect, useReducer, useRef, useState, type ReactNode } from "react";
import { DeckCanvas, type Editing, type CanvasApi, type CanvasHandle } from "./DeckCanvas";
import { LayersPanel } from "./LayersPanel";
import { PropsPanel } from "./PropsPanel";
import type { Box, Deck } from "./model";
import type { Tool } from "./canvasMath";

export interface DeckEditorProps {
  deck: Deck;
  onChange(): void;
  /** drawn over the board (e.g. agent cursors); see CanvasApi.boxToScreen */
  overlay?: (api: CanvasApi) => ReactNode;
  /** a region was dragged on a slide (slide index, box in EMU); needs regionMode */
  onRegionSelect?: (slide: number, box: Box) => void;
  /** 영역 지정 on: a drag on empty space picks a region instead of selecting */
  regionMode?: boolean;
  /** ⌘Z / ⇧⌘Z with nothing left to undo in memory */
  onHistoryKey?: (redo: boolean) => void;
  /** extra buttons after the editor's own (file history, import/export) */
  toolbar?: ReactNode;
  /** slides whose content changed from outside: highlighted in the layers list */
  flash?: number[];
  /** true while the person is dragging or typing on the board (outside changes wait) */
  onBusy?: (busy: boolean) => void;
}

const TOOLS: { tool: Tool; label: string; key: string }[] = [
  { tool: "select", label: "선택", key: "V" },
  { tool: "text", label: "글자", key: "T" },
  { tool: "rect", label: "사각형", key: "R" },
  { tool: "ellipse", label: "타원", key: "O" },
];

export function DeckEditor({ deck, onChange, overlay, onRegionSelect, regionMode, onHistoryKey, toolbar, flash, onBusy }: DeckEditorProps) {
  // the deck is edited in place, so a counter forces a re-render after each change
  const [, bump] = useReducer((n: number) => n + 1, 0);
  const [cur, setCur] = useState(0);
  const [sel, setSel] = useState<number[]>([]);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [tool, setTool] = useState<Tool>("select");
  const [dragging, setDragging] = useState(false);
  const canvas = useRef<CanvasHandle>(null);
  const picker = useRef<HTMLInputElement>(null);

  const count = deck.slides().length;
  // a shape that a step back removed simply stops being selected
  const slide = Math.min(cur, Math.max(0, count - 1));
  const shapeIds = new Set(deck.slides()[slide]?.shapes.map((s) => s.id) ?? []);
  const ids = sel.filter((id) => shapeIds.has(id));
  const live = editing && editing.slide === slide && shapeIds.has(editing.id) ? editing : null;

  // a pointer press on the board counts as busy until the release anywhere
  useEffect(() => {
    if (!dragging) return;
    const up = () => setDragging(false);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    return () => {
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
  }, [dragging]);
  const busy = dragging || !!editing;
  useEffect(() => {
    onBusy?.(busy);
  }, [busy, onBusy]);

  const changed = () => {
    bump();
    onChange();
  };
  const pickSlide = (i: number) => {
    setCur(i);
    setSel([]);
    canvas.current?.focusSlide(i);
  };
  const select = ({ slide: s, ids: next }: { slide: number; ids: number[] }) => {
    setCur(s);
    setSel(next);
  };

  return (
    <div className="flex size-full min-h-0 flex-col text-[var(--text)]" onPointerDownCapture={() => setDragging(true)}>
      <div className="flex shrink-0 flex-wrap items-center gap-1 border-b border-[var(--line)] px-2 py-1.5 text-[12px]">
        {TOOLS.map((t) => (
          <button
            key={t.tool}
            type="button"
            title={`${t.label} (${t.key})`}
            aria-pressed={tool === t.tool}
            onClick={() => setTool(t.tool)}
            className={`rounded-md px-2.5 py-1 ${tool === t.tool ? "bg-[var(--navy)] text-[var(--me-fg)]" : "hover:bg-[var(--chip)]"}`}
          >
            {t.label}
          </button>
        ))}
        <button type="button" title="사진 넣기 (끌어다 놓거나 ⌘V로 붙여넣어도 돼요)" onClick={() => picker.current?.click()} className="rounded-md px-2.5 py-1 hover:bg-[var(--chip)]">
          사진
        </button>
        <input
          ref={picker}
          type="file"
          accept="image/png,image/jpeg,image/gif,image/webp,image/bmp"
          multiple
          hidden
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = "";
            if (files.length) void canvas.current?.insertPictures(files);
          }}
        />
        <span className="mx-1 h-4 w-px bg-[var(--line)]" />
        <button type="button" title="이 화면에서 한 편집 취소 (⌘Z)" disabled={!deck.canUndo} onClick={() => { deck.undo(); changed(); }} className="rounded-md px-2 py-1 hover:bg-[var(--chip)] disabled:opacity-35">
          편집 취소
        </button>
        <button type="button" title="이 화면에서 취소한 편집 다시 (⇧⌘Z)" disabled={!deck.canRedo} onClick={() => { deck.redo(); changed(); }} className="rounded-md px-2 py-1 hover:bg-[var(--chip)] disabled:opacity-35">
          편집 다시
        </button>
        <span className="mx-1 h-4 w-px bg-[var(--line)]" />
        <button type="button" title="축소" onClick={() => canvas.current?.zoomBy(1 / 1.25)} className="rounded-md px-2 py-1 hover:bg-[var(--chip)]">
          −
        </button>
        <button type="button" title="확대" onClick={() => canvas.current?.zoomBy(1.25)} className="rounded-md px-2 py-1 hover:bg-[var(--chip)]">
          +
        </button>
        <button type="button" title="모든 슬라이드 보기 (⇧1)" onClick={() => canvas.current?.fit()} className="rounded-md px-2 py-1 hover:bg-[var(--chip)]">
          맞춤 보기
        </button>
        {toolbar && <span className="mx-1 h-4 w-px bg-[var(--line)]" />}
        {toolbar}
        <span className="ml-auto text-[11px] text-[var(--done)]">{count}장 · 슬라이드 {slide + 1}</span>
      </div>

      <div className="flex min-h-0 flex-1">
        <aside className="w-56 shrink-0 overflow-y-auto border-r border-[var(--line)]">
          <LayersPanel deck={deck} cur={slide} sel={ids} onPickSlide={pickSlide} onSelect={(next) => setSel(next)} onChange={changed} flash={flash} />
        </aside>

        <div className="relative min-w-0 flex-1">
          <DeckCanvas
            ref={canvas}
            deck={deck}
            onChange={changed}
            selection={{ slide, ids }}
            onSelect={select}
            editing={live}
            onEditing={setEditing}
            tool={tool}
            onTool={setTool}
            overlay={overlay}
            onRegionSelect={onRegionSelect}
            regionMode={regionMode}
            onHistoryKey={onHistoryKey}
          />
        </div>

        <aside className="w-60 shrink-0 overflow-y-auto border-l border-[var(--line)]">
          <PropsPanel deck={deck} cur={slide} sel={ids} onChange={changed} />
        </aside>
      </div>
    </div>
  );
}
