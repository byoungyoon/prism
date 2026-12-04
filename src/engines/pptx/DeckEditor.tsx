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
import { Presenter } from "./Presenter";
import { deckToPdf } from "./slideCanvas";
import { ToolMenu, type MenuItem } from "./ToolMenu";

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
  /** extra buttons after the editor's own (e.g. 영역 지정) */
  toolbar?: ReactNode;
  /** the parent's file actions (save, import…): shown in the 파일 menu, before PDF로 저장 */
  fileItems?: MenuItem[];
  /** the saved file's own history: the undo button falls back to it when nothing is left in memory */
  fileHistory?: { back: boolean; forward: boolean; go(redo: boolean): void };
  /** slides whose content changed from outside: highlighted in the layers list */
  flash?: number[];
  /** true while the person is dragging or typing on the board (outside changes wait) */
  onBusy?: (busy: boolean) => void;
  /** the file name the PDF is offered under (e.g. "발표자료.pdf") */
  pdfName?: string;
  /** writes the made PDF (e.g. through a save dialog); without it the browser downloads it */
  savePdf?: (bytes: Uint8Array, name: string) => Promise<void>;
  /** a PDF could not be made or written */
  onError?: (message: string) => void;
}

/** the browser's own download, for when no saver is given */
function downloadPdf(bytes: Uint8Array, name: string) {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/pdf" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const TOOLS: { tool: Tool; label: string; key: string }[] = [
  { tool: "select", label: "선택", key: "V" },
  { tool: "text", label: "글자", key: "T" },
];
/** folded into one 도형 menu */
const SHAPES: { tool: Tool; label: string; key: string }[] = [
  { tool: "rect", label: "사각형", key: "R" },
  { tool: "ellipse", label: "타원", key: "O" },
];
const BTN = "rounded-md px-2 py-1 hover:bg-[var(--chip)] disabled:opacity-35";

export function DeckEditor({ deck, onChange, overlay, onRegionSelect, regionMode, onHistoryKey, toolbar, fileItems = [], fileHistory, flash, onBusy, pdfName = "발표자료.pdf", savePdf, onError }: DeckEditorProps) {
  // the deck is edited in place, so a counter forces a re-render after each change
  const [, bump] = useReducer((n: number) => n + 1, 0);
  const [cur, setCur] = useState(0);
  const [sel, setSel] = useState<number[]>([]);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [tool, setTool] = useState<Tool>("select");
  const [dragging, setDragging] = useState(false);
  const canvas = useRef<CanvasHandle>(null);
  /** the slide show is on, starting at this slide */
  const [show, setShow] = useState<number | null>(null);
  /** making the PDF: pages done / total */
  const [pdf, setPdf] = useState<{ done: number; total: number } | null>(null);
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
  const present = (from: number) => {
    setEditing(null);
    setShow(from);
  };
  const exportPdf = async () => {
    if (pdf) return;
    setPdf({ done: 0, total: deck.slides().length });
    try {
      const bytes = await deckToPdf(deck, { title: pdfName.replace(/\.pdf$/i, ""), onPage: (done, total) => setPdf({ done, total }) });
      await (savePdf ?? (async (b, n) => downloadPdf(b, n)))(bytes, pdfName);
    } catch (e) {
      onError?.(`PDF로 저장하지 못했어요: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setPdf(null);
    }
  };
  // one undo button: this screen's edits first, then the saved file's own history (as ⌘Z does)
  const canUndo = deck.canUndo || !!fileHistory?.back;
  const canRedo = deck.canRedo || !!fileHistory?.forward;
  const undo = () => {
    if (deck.canUndo) {
      deck.undo();
      changed();
    } else fileHistory?.go(false);
  };
  const redo = () => {
    if (deck.canRedo) {
      deck.redo();
      changed();
    } else fileHistory?.go(true);
  };
  const shape = SHAPES.find((t) => t.tool === tool);
  const select = ({ slide: s, ids: next }: { slide: number; ids: number[] }) => {
    setCur(s);
    setSel(next);
  };

  return (
    <div
      className="flex size-full min-h-0 flex-col text-[var(--text)]"
      onPointerDownCapture={() => setDragging(true)}
      onKeyDown={(e) => {
        // F5 from the first slide, ⇧F5 from this one (as in PowerPoint)
        if (e.key !== "F5" || editing) return;
        e.preventDefault();
        present(e.shiftKey ? slide : 0);
      }}
    >
      <div className="flex shrink-0 flex-wrap items-center gap-0.5 border-b border-[var(--line)] bg-[var(--bg2)] px-2 py-1.5 text-[12px]">
        <ToolMenu
          label="파일 ▾"
          ariaLabel="파일"
          title="저장 · 불러오기 · PDF로 저장"
          items={[
            ...fileItems,
            {
              label: pdf ? `PDF 만드는 중… ${pdf.done}/${pdf.total}` : "PDF로 저장…",
              title: "모든 슬라이드를 PDF 파일 하나로 저장해요",
              disabled: !count || !!pdf,
              sep: fileItems.length > 0,
              run: () => void exportPdf(),
            },
          ]}
        />
        <span className="mx-1 h-4 w-px bg-[var(--line)]" />
        {TOOLS.map((t) => (
          <button
            key={t.tool}
            type="button"
            title={`${t.label} (${t.key})`}
            aria-pressed={tool === t.tool}
            onClick={() => setTool(t.tool)}
            className={`rounded-md px-2 py-1 ${tool === t.tool ? "bg-[var(--navy)] text-[var(--me-fg)]" : "hover:bg-[var(--chip)]"}`}
          >
            {t.label}
          </button>
        ))}
        <ToolMenu
          label={`${shape?.label ?? "도형"} ▾`}
          ariaLabel="도형"
          title="사각형 (R) · 타원 (O)"
          className={`rounded-md px-2 py-1 ${shape ? "bg-[var(--navy)] text-[var(--me-fg)]" : "hover:bg-[var(--chip)]"}`}
          items={SHAPES.map((t) => ({ label: t.label, hint: t.key, checked: tool === t.tool, run: () => setTool(t.tool) }))}
        />
        <button type="button" title="사진 넣기 (끌어다 놓거나 ⌘V로 붙여넣어도 돼요)" onClick={() => picker.current?.click()} className={BTN}>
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
        <div className="flex items-center">
          <button type="button" title="되돌리기 (⌘Z)" aria-label="되돌리기" disabled={!canUndo} onClick={undo} className="flex items-center rounded-l-md py-1 pr-1 pl-2 hover:bg-[var(--chip)] disabled:opacity-35">
            <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M5.5 3.5 2.5 6.5l3 3" />
              <path d="M2.5 6.5h7a4 4 0 0 1 0 8H7" />
            </svg>
          </button>
          <ToolMenu
            label="▾"
            ariaLabel="되돌리기 더 보기"
            title="다시 하기 (⇧⌘Z) · 저장된 파일 되돌리기"
            className="rounded-r-md py-1 pr-1.5 pl-0.5 text-[10px] text-[var(--done)] hover:bg-[var(--chip)]"
            items={[
              { label: "다시 하기", hint: "⇧⌘Z", disabled: !canRedo, run: redo },
              ...(fileHistory
                ? [
                    { label: "한 단계 전으로", title: "저장된 파일을 한 단계 되돌려요", disabled: !fileHistory.back, sep: true, run: () => fileHistory.go(false) },
                    { label: "다시 앞으로", title: "되돌린 파일을 다시 앞으로", disabled: !fileHistory.forward, run: () => fileHistory.go(true) },
                  ]
                : []),
            ]}
          />
        </div>
        <ToolMenu
          label="보기 ▾"
          ariaLabel="보기"
          title="확대 · 축소 · 맞춤 보기 (⌘ + 휠로도 확대·축소)"
          items={[
            { label: "확대", run: () => canvas.current?.zoomBy(1.25) },
            { label: "축소", run: () => canvas.current?.zoomBy(1 / 1.25) },
            { label: "맞춤 보기", hint: "⇧1", title: "모든 슬라이드 보기", run: () => canvas.current?.fit() },
            { label: "50%", sep: true, run: () => canvas.current?.zoomTo(0.5) },
            { label: "100%", run: () => canvas.current?.zoomTo(1) },
            { label: "200%", run: () => canvas.current?.zoomTo(2) },
          ]}
        />
        {toolbar}
        <span title={`모두 ${count}장 중 ${slide + 1}번째 슬라이드`} className="ml-auto px-1.5 text-[11px] tabular-nums text-[var(--done)]">
          {count ? slide + 1 : 0}/{count}
        </span>
        <div className="flex items-center overflow-hidden rounded-full" style={{ background: "var(--amber)", color: "#2B2520" }}>
          <button type="button" title="첫 장부터 전체 화면으로 발표해요 (F5) · ← → 넘기기 · Esc 끝내기" disabled={!count} onClick={() => present(0)} className="py-1 pr-1.5 pl-3 font-semibold hover:bg-black/5 disabled:opacity-35">
            ▶ 발표하기
          </button>
          <ToolMenu
            label="▾"
            ariaLabel="발표 더 보기"
            title="이 장부터 발표 (⇧F5)"
            align="right"
            disabled={!count}
            className="border-l border-black/10 py-1 pr-2.5 pl-1.5 text-[10px] hover:bg-black/5"
            items={[
              { label: "처음부터", hint: "F5", run: () => present(0) },
              { label: "이 장부터", hint: "⇧F5", title: `지금 고른 슬라이드 ${slide + 1}부터 발표해요`, run: () => present(slide) },
            ]}
          />
        </div>
      </div>

      <div className="flex min-h-0 flex-1">
        {/* side panels give way before the canvas does (narrow window or ⌘+ app zoom) */}
        <aside className="w-56 min-w-32 shrink overflow-y-auto border-r border-[var(--line)]">
          <LayersPanel deck={deck} cur={slide} sel={ids} onPickSlide={pickSlide} onSelect={(next) => setSel(next)} onChange={changed} flash={flash} />
        </aside>

        <div className="relative min-w-48 flex-1">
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

        <aside className="w-60 min-w-52 shrink overflow-y-auto border-l border-[var(--line)]">
          <PropsPanel deck={deck} cur={slide} sel={ids} onChange={changed} />
        </aside>
      </div>
      {show != null && <Presenter deck={deck} start={show} onClose={() => setShow(null)} />}
    </div>
  );
}
