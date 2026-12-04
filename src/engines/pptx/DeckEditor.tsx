// The PPTX editor: a tool bar on top, slide and element layers on the left, the board in the
// middle and properties on the right. It edits the Deck it is given and reports each change through
// onChange; reading and saving the file is the parent's job. The parent may swap in a new Deck (a
// reload): the slide and selection state stays here, so the view does not jump.
import { useEffect, useReducer, useRef, useState, type ReactNode } from "react";
import { DeckCanvas, type Editing, type CanvasApi, type CanvasHandle } from "./DeckCanvas";
import { LayersPanel } from "./LayersPanel";
import { PropsPanel } from "./PropsPanel";
import { EMU_PX, type Box, type Deck, type ShapeClip } from "./model";
import type { Tool } from "./canvasMath";
import { actionFor, getKeyStyle, useKeyStyle, type Action } from "./keymap";
import { ShortcutHelp } from "./ShortcutHelp";
import { Presenter } from "./Presenter";
import { deckToPdf } from "./slideCanvas";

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
  { tool: "rect", label: "사각형", key: "R" },
  { tool: "ellipse", label: "타원", key: "O" },
  { tool: "line", label: "선", key: "L" },
];

/** font sizes ⇧⌘> / ⇧⌘< step through (as in PowerPoint) */
const SIZES = [8, 9, 10, 10.5, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 40, 44, 48, 54, 60, 66, 72, 80, 88, 96, 120, 144];
const nextSize = (pt: number, step: 1 | -1) =>
  step > 0 ? (SIZES.find((x) => x > pt + 0.01) ?? Math.round(pt * 1.1)) : ([...SIZES].reverse().find((x) => x < pt - 0.01) ?? Math.max(1, Math.round(pt * 0.9)));

/** the board's clipboard: shapes copied with ⌘C (kept across reloads of the deck) */
let clip: ShapeClip | null = null;
/** how many times the same copy was pasted on its own slide (each lands a step lower-right) */
let pastes = 0;

/** a key in a field (or a button's Enter/Space) is the field's own, never a board shortcut */
function isField(t: EventTarget | null, key = ""): boolean {
  if (!(t instanceof HTMLElement)) return false;
  if (t.isContentEditable) return true;
  const tag = t.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if ((tag === "BUTTON" || tag === "A" || t.getAttribute("role") === "button") && (key === "Enter" || key === " ")) return true;
  return false;
}

export function DeckEditor({ deck, onChange, overlay, onRegionSelect, regionMode, onHistoryKey, toolbar, flash, onBusy, pdfName = "발표자료.pdf", savePdf, onError }: DeckEditorProps) {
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
  const root = useRef<HTMLDivElement>(null);
  const [keyStyle] = useKeyStyle();
  const [help, setHelp] = useState(false);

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
  const select = ({ slide: s, ids: next }: { slide: number; ids: number[] }) => {
    setCur(s);
    setSel(next);
  };

  // ── shortcuts ──
  // Read on the window, not on the board: a click on the tool bar or the layers list moves focus off
  // the board, and the keys used to stop working then. Keys in a text field are never touched.

  /** the action a shortcut asks for; true when it was used (the browser's own meaning is stopped) */
  const act = (a: Action): boolean => {
    const shapes = deck.slides()[slide]?.shapes ?? [];
    const picked = shapes.filter((s) => ids.includes(s.id));
    const textable = picked.filter((s) => s.textable);
    switch (a.do) {
      case "undo":
      case "redo": {
        const redo = a.do === "redo";
        // in-memory steps first; with none left, the parent steps back the file's history
        if (redo ? !deck.canRedo : !deck.canUndo) {
          onHistoryKey?.(redo);
          return true;
        }
        if (redo) deck.redo();
        else deck.undo();
        changed();
        const left = deck.slides()[slide]?.shapes.map((s) => s.id) ?? [];
        setSel(ids.filter((id) => left.includes(id)));
        return true;
      }
      case "copy":
      case "cut": {
        if (!ids.length) return false;
        clip = deck.copyShapes(slide, ids);
        pastes = 0;
        // the system clipboard gets the text, so an older picture there is not pasted instead
        const text = picked.map((s) => s.text).filter(Boolean).join("\n");
        void navigator.clipboard?.writeText(text || " ").catch(() => {});
        if (a.do === "cut") {
          deck.deleteShapes(slide, ids);
          setSel([]);
          changed();
        }
        return true;
      }
      case "paste":
        return false; // handled by the paste event below (pictures) or its fallback
      case "selectAll":
        setSel(shapes.map((s) => s.id));
        return true;
      case "duplicate":
        if (!ids.length) return true;
        setSel(deck.duplicateShapes(slide, ids));
        changed();
        return true;
      case "delete":
        if (!ids.length) return false;
        deck.deleteShapes(slide, ids);
        setSel([]);
        changed();
        return true;
      case "nudge": {
        if (!picked.length) return false;
        const d = (a.big ? 10 : 1) * EMU_PX;
        deck.batch(() => {
          for (const s of picked) deck.setBox(slide, s.id, { x: s.x + a.dx * d, y: s.y + a.dy * d, w: s.w, h: s.h });
        });
        changed();
        return true;
      }
      case "escape":
        if (help) setHelp(false);
        else if (tool !== "select") setTool("select");
        else if (ids.length) setSel([]);
        else return false;
        return true;
      case "edit": {
        const s = picked.length === 1 ? picked[0] : null;
        if (!s?.textable || (s.kind !== "text" && s.kind !== "shape")) return false;
        setEditing({ slide, id: s.id });
        return true;
      }
      case "group": {
        const id = deck.groupShapes(slide, ids, a.frame ? `프레임 ${slide + 1}-${ids.length}` : undefined);
        if (id != null) {
          setSel([id]);
          changed();
        }
        return true;
      }
      case "ungroup": {
        const groups = picked.filter((s) => s.kind === "group");
        if (!groups.length) return true;
        const out: number[] = [];
        deck.batch(() => {
          for (const g of groups) out.push(...deck.ungroupShapes(slide, g.id));
        });
        setSel([...ids.filter((id) => !groups.some((g) => g.id === id)), ...out]);
        changed();
        return true;
      }
      case "arrange": {
        if (!ids.length) return true;
        // keep the selection's order: the top-most goes first when moving backwards
        const order = picked.map((s) => s.id);
        if (a.how === "backward" || a.how === "back") order.reverse();
        deck.batch(() => {
          for (const id of order) deck.arrange(slide, id, a.how);
        });
        changed();
        return true;
      }
      case "bold":
      case "italic": {
        if (!textable.length) return true;
        const k = a.do;
        const on = !textable[0].paras.some((p) => p.runs.some((r) => r[k]));
        deck.batch(() => {
          for (const s of textable) deck.setTextStyle(slide, s.id, { [k]: on });
        });
        changed();
        return true;
      }
      case "fontSize": {
        if (!textable.length) return true;
        deck.batch(() => {
          for (const s of textable) deck.setTextStyle(slide, s.id, { size: nextSize(s.paras[0]?.runs[0]?.size ?? 18, a.step) });
        });
        changed();
        return true;
      }
      case "tool":
        setTool(a.tool);
        return true;
      case "fit":
        canvas.current?.fit();
        return true;
      case "zoom":
        canvas.current?.zoomBy(a.factor);
        return true;
      case "newSlide": {
        if (!count) return true;
        const at = deck.duplicateSlide(slide, true);
        changed();
        pickSlide(at);
        return true;
      }
      case "present":
        if (!count) return true;
        present(a.fromHere ? slide : 0);
        return true;
      case "help":
        setHelp((h) => !h);
        return true;
    }
  };
  const actRef = useRef(act);
  actRef.current = act;
  const selRef = useRef({ slide, ids });
  selRef.current = { slide, ids };
  const showRef = useRef(show);
  showRef.current = show;
  const editingRef = useRef(editing);
  editingRef.current = editing;
  /** a ⌘V waiting to learn whether the system clipboard holds pictures */
  const pendingPaste = useRef<number | null>(null);

  useEffect(() => {
    /** the board takes keys when focus is on it, elsewhere in this editor, or nowhere (body) */
    const owns = (t: EventTarget | null) => {
      const el = root.current;
      if (!el || !el.getClientRects().length) return false; // hidden (another mode is showing)
      return t === document.body || t === document.documentElement || t == null || (t instanceof Node && el.contains(t));
    };
    const pasteShapes = () => {
      if (!clip) return;
      const s = selRef.current.slide;
      pastes += 1;
      const nudge = clip.from === deck.slidePaths()[s] ? 190500 * pastes : 0;
      try {
        const next = deck.pasteShapes(s, clip, nudge);
        setSel(next);
        setTool("select");
        changed();
      } catch (err) {
        console.warn(err);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || showRef.current != null || editingRef.current) return;
      if (!owns(e.target) || isField(e.target, e.key)) return;
      const a = actionFor(e, getKeyStyle());
      if (!a) return;
      if (a.do === "paste") {
        // let the paste event run first: pictures there win; otherwise our copied shapes go in
        if (pendingPaste.current) clearTimeout(pendingPaste.current);
        pendingPaste.current = window.setTimeout(() => {
          pendingPaste.current = null;
          pasteShapes();
        }, 60);
        return;
      }
      let used = false;
      try {
        used = actRef.current(a);
      } catch (err) {
        console.warn(err);
        onError?.(`단축키를 처리하지 못했어요: ${err instanceof Error ? err.message : String(err)}`);
        used = true;
      }
      if (used) e.preventDefault();
    };
    const onPaste = (e: ClipboardEvent) => {
      if (showRef.current != null || editingRef.current || !owns(e.target) || isField(e.target)) return;
      const files = Array.from(e.clipboardData?.items ?? [])
        .filter((it) => it.kind === "file" && it.type.startsWith("image/"))
        .map((it) => it.getAsFile())
        .filter((f): f is File => !!f);
      if (pendingPaste.current) {
        clearTimeout(pendingPaste.current);
        pendingPaste.current = null;
      }
      e.preventDefault();
      if (files.length) void canvas.current?.insertPictures(files);
      else pasteShapes();
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("paste", onPaste);
      if (pendingPaste.current) clearTimeout(pendingPaste.current);
    };
    // reads the latest state through refs
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deck]);

  return (
    <div
      ref={root}
      className="relative flex size-full min-h-0 flex-col text-[var(--text)]"
      onPointerDownCapture={() => setDragging(true)}
    >
      <div className="flex shrink-0 flex-wrap items-center gap-1 border-b border-[var(--line)] px-2 py-1.5 text-[12px]">
        {TOOLS.map((t) => (
          <button
            key={t.tool}
            type="button"
            title={keyStyle === "figma" ? `${t.label} (${t.key})` : t.label}
            aria-pressed={tool === t.tool}
            onClick={() => setTool(t.tool)}
            className={`rounded-md px-2 py-1 ${tool === t.tool ? "bg-[var(--navy)] text-[var(--me-fg)]" : "hover:bg-[var(--chip)]"}`}
          >
            {t.label}
          </button>
        ))}
        <button type="button" title="사진 넣기 (끌어다 놓거나 ⌘V로 붙여넣어도 돼요)" onClick={() => picker.current?.click()} className="rounded-md px-2 py-1 hover:bg-[var(--chip)]">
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
        <button type="button" title="이 화면에서 한 편집 취소 (⌘Z)" aria-label="편집 취소" disabled={!deck.canUndo} onClick={() => { deck.undo(); changed(); }} className="rounded-md px-2 py-0.5 text-[15px] leading-none hover:bg-[var(--chip)] disabled:opacity-35">
          ↶
        </button>
        <button type="button" title="이 화면에서 취소한 편집 다시 (⇧⌘Z)" aria-label="편집 다시" disabled={!deck.canRedo} onClick={() => { deck.redo(); changed(); }} className="rounded-md px-2 py-0.5 text-[15px] leading-none hover:bg-[var(--chip)] disabled:opacity-35">
          ↷
        </button>
        <span className="mx-1 h-4 w-px bg-[var(--line)]" />
        <button type="button" title="축소" onClick={() => canvas.current?.zoomBy(1 / 1.25)} className="rounded-md px-2 py-1 hover:bg-[var(--chip)]">
          −
        </button>
        <button type="button" title="확대" onClick={() => canvas.current?.zoomBy(1.25)} className="rounded-md px-2 py-1 hover:bg-[var(--chip)]">
          +
        </button>
        <button type="button" title="모든 슬라이드 보기 (⇧1)" onClick={() => canvas.current?.fit()} className="rounded-md px-2 py-1 hover:bg-[var(--chip)]">
          맞춤
        </button>
        <span className="mx-1 h-4 w-px bg-[var(--line)]" />
        <button type="button" title="첫 장부터 전체 화면으로 발표해요 (F5) · ← → 넘기기 · Esc 끝내기" disabled={!count} onClick={() => present(0)} className="rounded-md px-2 py-1 font-semibold hover:bg-[var(--chip)] disabled:opacity-35">
          ▶ 발표하기
        </button>
        <button type="button" title={`지금 고른 슬라이드 ${slide + 1}부터 발표해요 (⇧F5)`} disabled={!count} onClick={() => present(slide)} className="rounded-md px-2 py-1 hover:bg-[var(--chip)] disabled:opacity-35">
          이 장부터
        </button>
        <button type="button" title="모든 슬라이드를 PDF 파일 하나로 저장해요" disabled={!count || !!pdf} onClick={() => void exportPdf()} className="rounded-md px-2 py-1 hover:bg-[var(--chip)] disabled:opacity-35">
          {pdf ? `PDF 만드는 중… ${pdf.done}/${pdf.total}` : "PDF로 저장"}
        </button>
        <button
          type="button"
          data-shortcut-button
          title="단축키 보기 · 피그마식/파워포인트식 고르기 (?)"
          aria-pressed={help}
          onClick={() => setHelp((h) => !h)}
          aria-label="단축키"
          className={`grid size-6 place-items-center rounded-full text-[12px] font-semibold ${help ? "bg-[var(--navy)] text-[var(--me-fg)]" : "hover:bg-[var(--chip)]"}`}
          style={{ border: "1px solid var(--line)" }}
        >
          ?
        </button>
        {toolbar && <span className="mx-1 h-4 w-px bg-[var(--line)]" />}
        {toolbar}
        <span title={`모두 ${count}장 중 ${slide + 1}번째 슬라이드`} className="ml-auto pl-1 text-[11px] tabular-nums text-[var(--done)]">
          {count ? slide + 1 : 0}/{count}장
        </span>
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
          />
        </div>

        <aside className="w-60 shrink-0 overflow-y-auto border-l border-[var(--line)]">
          <PropsPanel deck={deck} cur={slide} sel={ids} onChange={changed} />
        </aside>
      </div>
      {help && <ShortcutHelp onClose={() => setHelp(false)} />}
      {show != null && <Presenter deck={deck} start={show} onClose={() => setShow(null)} />}
    </div>
  );
}
