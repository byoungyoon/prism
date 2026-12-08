// The PPTX editor: a tool bar on top, slide and element layers on the left, the board in the
// middle and properties on the right. It edits the Deck it is given and reports each change through
// onChange; reading and saving the file is the parent's job. The parent may swap in a new Deck (a
// reload): the slide and selection state stays here, so the view does not jump.
import { useEffect, useReducer, useRef, useState, type ReactNode } from "react";
import { DeckCanvas, type Editing, type CanvasApi, type CanvasHandle } from "./DeckCanvas";
import { LayersPanel } from "./LayersPanel";
import { PropsPanel } from "./PropsPanel";
import { EMU_PX, type Box, type Deck, type ShapeClip } from "./model";
import { unionBox, type Tool } from "./canvasMath";
import { actionFor, getKeyStyle, useKeyStyle, type Action } from "./keymap";
import { ShortcutHelp } from "./ShortcutHelp";
import { PolishButton, PolishSheet } from "../../deckai/PolishButton";
import { Presenter } from "./Presenter";
import { PresenterView } from "./PresenterView";
import { NotesPanel } from "./NotesPanel";
import { deckToPdf } from "./slideCanvas";
import { ToolMenu, type MenuItem } from "./ToolMenu";
import { ArrangeMenu } from "./ArrangeMenu";
import { ShapeGallery } from "./ShapeGallery";
import { setTextFormat } from "./textFormat";
import { TableInsert } from "./TableInsert";
import { applyFormat, readFormat, type PaintFormat } from "./formatPainter";
import { slidesHistoryItems } from "../../slides/versions";
import { ConsistencyPanel, type ConsistencyPanelProps } from "../../deckai/ConsistencyPanel";
import { autoMatch } from "../../deckai/autoMatch";
import { MoreTools } from "./MoreTools";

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
  /** Prism Slides: who works on which slide (by slide index), shown on the thumbnails */
  owners?: Record<number, string>;
  /** 이 장 다듬어 줘: sends the polish request to the PPTX tab's AI; without it the button is not shown */
  onPolishSend?: (text: string) => Promise<void>;
  /** true while the person is dragging or typing on the board (outside changes wait) */
  onBusy?: (busy: boolean) => void;
  /** the file name the PDF is offered under (e.g. "발표자료.pdf") */
  pdfName?: string;
  /** writes the made PDF (e.g. through a save dialog); without it the browser downloads it */
  savePdf?: (bytes: Uint8Array, name: string) => Promise<void>;
  /** a PDF could not be made or written */
  onError?: (message: string) => void;
  /** go to this slide (each new `seq`): the view follows the AI while it works */
  follow?: { slide: number; seq: number };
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
  { tool: "line", label: "선", key: "L" },
];
const BTN = "rounded-md px-2 py-1 hover:bg-[var(--chip)] disabled:opacity-35";

/** font sizes ⇧⌘> / ⇧⌘< step through (as in PowerPoint) */
const SIZES = [8, 9, 10, 10.5, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 40, 44, 48, 54, 60, 66, 72, 80, 88, 96, 120, 144];
const nextSize = (pt: number, step: 1 | -1) =>
  step > 0 ? (SIZES.find((x) => x > pt + 0.01) ?? Math.round(pt * 1.1)) : ([...SIZES].reverse().find((x) => x < pt - 0.01) ?? Math.max(1, Math.round(pt * 0.9)));

/** the board's clipboard: shapes copied with ⌘C (kept across reloads of the deck) */
let clip: ShapeClip | null = null;
/** how many times the same copy was pasted on its own slide (each lands a step lower-right) */
let pastes = 0;
/** where the pointer was at the last paste on the board (pasting again there steps lower-right) */
let pasteSpot: { slide: number; x: number; y: number } | null = null;
/** the look last copied with the format painter (⌥⌘C or the brush); kept across reloads like clip */
let copied: PaintFormat | null = null;

/** the brush pointer over the board while the painter is on */
const BRUSH_CURSOR = `url("data:image/svg+xml,${encodeURIComponent(
  "<svg xmlns='http://www.w3.org/2000/svg' width='24' height='24' viewBox='0 0 24 24'><path d='M19 3l2 2-9.5 9.5-2-2z' fill='%23444'/><path d='M8.5 13.5c-2 0-3.5 1-3.5 3 0 1.5-1 2.5-2 3 2 1 5.5 1 6.5-1.5.8-1.5.5-3.5-1-4.5z' fill='%23d97706'/></svg>",
)}") 2 22, crosshair`;

/** the same shape list (order aside) */
const sameIds = (a: number[], b: number[]) => a.length === b.length && a.every((id) => b.includes(id));

/** a key in a field (or a button's Enter/Space) is the field's own, never a board shortcut */
/** inputs that take no typing: they only want arrows / space / letters, so ⌘ shortcuts still go to the board */
const NON_TEXT_INPUTS = new Set(["checkbox", "radio", "range", "color", "button", "submit", "reset", "file", "image"]);

function isField(t: EventTarget | null, key = "", mod = false): boolean {
  if (!(t instanceof HTMLElement)) return false;
  if (t.isContentEditable) return true;
  const tag = t.tagName;
  if (tag === "TEXTAREA") return true;
  if (tag === "INPUT") return !(mod && NON_TEXT_INPUTS.has((t as HTMLInputElement).type));
  if (tag === "SELECT") return !mod; // a picked list (글꼴 등) keeps arrows/letters, but ⌘D·⌘Z still work
  const role = t.getAttribute("role");
  if ((tag === "BUTTON" || tag === "A" || role === "button" || role === "tab" || role === "option" || role === "menuitem") && (key === "Enter" || key === " ")) return true;
  return false;
}

export function DeckEditor({ deck, onChange, overlay, onRegionSelect, regionMode, onHistoryKey, toolbar, fileItems = [], fileHistory, flash, onBusy, pdfName = "발표자료.pdf", savePdf, onError, owners, onPolishSend, follow }: DeckEditorProps) {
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
  /** 발표 연습 (presenter view) is on, starting at this slide */
  const [practice, setPractice] = useState<number | null>(null);
  /** making the PDF: pages done / total */
  const [pdf, setPdf] = useState<{ done: number; total: number } | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const [keyStyle] = useKeyStyle();
  const [help, setHelp] = useState(false);
  /** the format painter: the look it applies, and whether it stays on until Esc (a double click) */
  const [paint, setPaint] = useState<{ fmt: PaintFormat; sticky: boolean } | null>(null);
  const paintRef = useRef(paint);
  paintRef.current = paint;
  /** 이 장 다듬어 줘 sheet: the slide indexes it is for (null = closed) */
  const [polish, setPolish] = useState<number[] | null>(null);
  /** 디자인 맞추기 패널 (auto: 버튼 한 번으로 맞춘 결과) */
  const [consistency, setConsistency] = useState<{ auto?: ConsistencyPanelProps["auto"] } | null>(null);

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
  useEffect(() => {
    if (!follow || follow.slide >= deck.slides().length) return;
    setCur(follow.slide);
    canvas.current?.focusSlide(follow.slide);
  }, [follow?.seq]); // eslint-disable-line react-hooks/exhaustive-deps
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

  /** takes the look of the first copyable shape in the selection (kept as the copied look) */
  const copyFromSelection = () => {
    const shapes = deck.slides()[slide]?.shapes ?? [];
    const f = shapes
      .filter((s) => ids.includes(s.id))
      .map(readFormat)
      .find((x): x is PaintFormat => !!x);
    if (f) copied = f;
  };
  /** writes a look onto the given shapes of a slide (one undo step) */
  const applyPaintTo = (s: number, targets: number[], fmt: PaintFormat) => {
    if (applyFormat(deck, s, targets, fmt)) changed();
  };
  const paintOff = () => {
    paintRef.current = null;
    setPaint(null);
  };

  const select = ({ slide: s, ids: next }: { slide: number; ids: number[] }) => {
    // a click on another shape while the painter is on: the look goes onto what was picked
    const p = paintRef.current;
    if (p && next.length && !(s === slide && sameIds(next, sel))) {
      applyPaintTo(s, next, p.fmt);
      if (!p.sticky) paintOff();
    }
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
      case "paintCopy": {
        // ⌥⌘C: take the look of the selection, and the next shape picked gets it
        copyFromSelection();
        if (!copied) return false;
        setPaint({ fmt: copied, sticky: false });
        paintRef.current = { fmt: copied, sticky: false };
        return true;
      }
      case "paintPaste":
        // ⌥⌘V: the copied look goes onto the selection now
        if (!copied || !ids.length) return false;
        applyPaintTo(slide, ids, copied);
        return true;
      case "escape":
        if (help) setHelp(false);
        else if (paint) paintOff();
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
      case "underline": {
        if (!textable.length) return true;
        setTextFormat(deck, slide, textable.map((s) => s.id), { underline: !textable[0].paras.some((p) => p.runs.some((r) => r.underline)) });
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
  const showRef = useRef(show ?? practice);
  showRef.current = show ?? practice;
  const editingRef = useRef(editing);
  editingRef.current = editing;
  /** a ⌘V waiting to learn whether the system clipboard holds pictures */
  const pendingPaste = useRef<number | null>(null);

  useEffect(() => {
    /** the board takes keys while it is showing, wherever focus is (file tabs, chat panel buttons,
     *  slide list, side panel…) — except inside another open dialog / menu, which has its own keys.
     *  Typing places are left out separately by isField. */
    const owns = (t: EventTarget | null) => {
      const el = root.current;
      if (!el || !el.getClientRects().length) return false; // hidden (another mode is showing)
      if (t === document.body || t === document.documentElement || t == null || !(t instanceof Element)) return true;
      if (el.contains(t)) return true;
      const pop = t.closest('[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"],[aria-modal="true"]');
      return !pop || pop.contains(el);
    };
    const pasteShapes = () => {
      if (!clip) return;
      // the pointer over a slide or its work area (작업대): the copies are centred there, as in Figma
      const spot = canvas.current?.pointerSpot() ?? null;
      const s = spot ? spot.slide : selRef.current.slide;
      const same = !!spot && !!pasteSpot && pasteSpot.slide === spot.slide && Math.hypot(pasteSpot.x - spot.x, pasteSpot.y - spot.y) < EMU_PX * 4;
      pastes = spot && !same ? 0 : pastes + 1;
      pasteSpot = spot;
      const nudge = spot ? 0 : clip.from === deck.slidePaths()[s] ? 190500 * pastes : 0;
      try {
        let next: number[] = [];
        const c = clip;
        deck.batch(() => {
          next = deck.pasteShapes(s, c, nudge);
          if (!spot) return;
          const made = deck.slides()[s]?.shapes.filter((x) => next.includes(x.id)) ?? [];
          const u = unionBox(made);
          if (!u) return;
          const step = 190500 * pastes;
          const dx = Math.round(spot.x - (u.x + u.w / 2) + step);
          const dy = Math.round(spot.y - (u.y + u.h / 2) + step);
          for (const m of made) deck.setBox(s, m.id, { x: m.x + dx, y: m.y + dy, w: m.w, h: m.h });
        });
        if (s !== selRef.current.slide) setCur(s);
        setSel(next);
        setTool("select");
        changed();
      } catch (err) {
        console.warn(err);
      }
    };
    /** WebKit (the Mac app) can leave focus on a field that is no longer shown (a closed tab or panel):
     *  keys still go there, so a hidden target counts as nowhere (body) */
    const shown = (t: EventTarget | null) =>
      t instanceof Element && t !== document.body && t !== document.documentElement && !t.getClientRects().length ? null : t;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || showRef.current != null || editingRef.current) return;
      const t = shown(e.target);
      if (!owns(t) || isField(t, e.key, e.metaKey || e.ctrlKey)) return;
      // ⌘⏎: 발표 연습 from the current slide
      if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        if (deck.slides().length) {
          setEditing(null);
          setPractice(selRef.current.slide);
        }
        return;
      }
      // not in a typing place, so a 'composing' flag (WebKit with 한글 자판 on) is not real typing
      const a = actionFor(e, getKeyStyle(), true);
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
      const t = shown(e.target);
      if (showRef.current != null || editingRef.current || !owns(t) || isField(t)) return;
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
      <div className="flex shrink-0 flex-wrap items-center gap-0.5 border-b border-[var(--line)] bg-[var(--bg2)] px-2 py-1.5 text-[12px]">
        <ToolMenu
          label="파일 ▾"
          ariaLabel="파일"
          title="저장 · 불러오기 · PDF로 저장"
          items={[
            ...fileItems,
            ...slidesHistoryItems(),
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
        <button
          type="button"
          title="새 장 넣기 · 지금 장 바로 뒤에 빈 장을 하나 넣어요"
          disabled={!count}
          onClick={() => {
            const at = deck.duplicateSlide(slide, true);
            changed();
            pickSlide(at);
          }}
          className={`${BTN} font-semibold`}
        >
          ＋ 새 장
        </button>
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
        <ToolMenu
          label={`${shape?.label ?? "도형"} ▾`}
          ariaLabel="도형"
          title="사각형 (R) · 타원 (O) · 선 (L)"
          className={`rounded-md px-2 py-1 ${shape ? "bg-[var(--navy)] text-[var(--me-fg)]" : "hover:bg-[var(--chip)]"}`}
          items={SHAPES.map((t) => ({ label: t.label, hint: t.key, checked: tool === t.tool, run: () => setTool(t.tool) }))}
        />
        <ShapeGallery active={tool.startsWith("shape:") ? tool.slice(6) : null} onPick={(prst) => setTool(`shape:${prst}`)} />
        <button type="button" title="사진 넣기 · 사진 파일을 끌어다 놓거나 ⌘V로 붙여넣어도 돼요" onClick={() => picker.current?.click()} className={BTN}>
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
        <span className="mx-1 h-4 w-px bg-[var(--line)]" />
        {onPolishSend && <PolishButton className={BTN} onClick={() => setPolish([slide])} />}
        <button
          type="button"
          title="모든 장의 글꼴·글자 크기·글자색·정렬을 가장 많이 쓴 것으로 한 번에 맞춰요 (되돌릴 수 있어요)"
          disabled={!count}
          aria-pressed={!!consistency}
          onClick={() => {
            try {
              const r = autoMatch(deck);
              if (r.fixed.length) changed();
              setConsistency({ auto: { summary: r.summary, count: r.fixed.length, left: r.left, version: deck.version } });
            } catch (e) {
              onError?.(`디자인을 맞추지 못했어요: ${e instanceof Error ? e.message : String(e)}`);
            }
          }}
          className={BTN}
        >
          디자인 맞추기
        </button>
        {toolbar}
        <MoreTools active={!!paint} note={paint ? "모양 복사 중" : undefined}>
        <TableInsert deck={deck} slide={slide} onInserted={(id) => (setSel([id]), changed())} onError={onError} />
        <ArrangeMenu deck={deck} slide={slide} ids={ids} onChange={changed} onError={onError} />
        <button
          type="button"
          data-paint-button
          data-keep-open
          title={`모양 복사 (붓) — 도형을 고르고 누른 뒤 다른 도형을 누르면 색·글자 모양이 똑같이 입혀져요 · 두 번 누르면 Esc까지 계속 · 복사 ⌥⌘C · 붙여넣기 ⌥⌘V`}
          aria-pressed={!!paint}
          aria-label="서식 복사"
          onClick={(e) => {
            // a second click of a double click keeps the painter on until Esc
            if (paint) {
              if (e.detail >= 2 && !paint.sticky) {
                setPaint({ ...paint, sticky: true });
                paintRef.current = { ...paint, sticky: true };
              } else paintOff();
              return;
            }
            copyFromSelection();
            if (!copied) return;
            setPaint({ fmt: copied, sticky: e.detail >= 2 });
            paintRef.current = { fmt: copied, sticky: e.detail >= 2 };
          }}
          className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-left ${paint ? "bg-[var(--navy)] text-[var(--me-fg)]" : "hover:bg-[var(--chip)]"}`}
        >
          <svg aria-hidden width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M19 3l2 2-9.5 9.5-2-2z" />
            <path d="M8.5 13.5c-2 0-3.5 1-3.5 3 0 1.5-1 2.5-2 3 2 1 5.5 1 6.5-1.5.8-1.5.5-3.5-1-4.5z" />
          </svg>
          모양 복사
        </button>
        <button
          type="button"
          data-shortcut-button
          title="단축키 보기 · 피그마식/파워포인트식 고르기 (?)"
          aria-pressed={help}
          onClick={() => setHelp((h) => !h)}
          aria-label="단축키 보기"
          className={`inline-flex items-center gap-1 rounded-md px-2 py-1 ${help ? "bg-[var(--navy)] text-[var(--me-fg)]" : "text-[var(--text)] hover:bg-[var(--chip)]"}`}
        >
          <svg aria-hidden width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <rect x="2.5" y="6" width="19" height="12" rx="2" />
            <path d="M6.5 10h.01M10 10h.01M14 10h.01M17.5 10h.01M8 14h8" />
          </svg>
          단축키 보기
        </button>
        </MoreTools>
        <ToolMenu
          label="보기 ▾"
          ariaLabel="보기"
          align="right"
          title="확대 · 축소 · 맞춤 보기 (⌘ + 휠로도 확대·축소)"
          items={[
            { label: "확대", run: () => canvas.current?.zoomBy(1.25) },
            { label: "축소", run: () => canvas.current?.zoomBy(1 / 1.25) },
            { label: "맞춤 보기", hint: "⇧1", title: "모든 슬라이드 보기", run: () => canvas.current?.fit() },
            { label: "50%", sep: true, run: () => canvas.current?.zoomTo(0.5) },
            { label: "100%", run: () => canvas.current?.zoomTo(1) },
            { label: "200%", run: () => canvas.current?.zoomTo(2) },
            { label: "단축키 보기", hint: "?", title: "단축키 목록 · 피그마식/파워포인트식 고르기", sep: true, run: () => setHelp(true) },
          ]}
        />
        <span title={`모두 ${count}장 중 ${slide + 1}번째 슬라이드`} className="ml-auto px-1.5 text-[11px] tabular-nums text-[var(--done)]">
          {count ? slide + 1 : 0}/{count}
        </span>
        <button
          type="button"
          title="발표 연습 (⌘⏎) · 지금 장부터 · 다음 장·노트·타이머가 보이는 발표자 화면"
          disabled={!count}
          onClick={() => {
            setEditing(null);
            setPractice(slide);
          }}
          className={`${BTN} mr-1`}
          style={{ border: "1px solid var(--line)" }}
        >
          발표 연습
        </button>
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
          <LayersPanel deck={deck} cur={slide} sel={ids} onPickSlide={pickSlide} onSelect={(next) => setSel(next)} onChange={changed} flash={flash} owners={owners} onPolish={onPolishSend ? setPolish : undefined} />
        </aside>

        <div className="flex min-w-48 flex-1 flex-col">
        <div className="relative min-h-0 flex-1" style={paint ? { cursor: BRUSH_CURSOR } : undefined}>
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
        <NotesPanel deck={deck} slide={slide} onChange={changed} />
        </div>

        <aside className="w-60 min-w-52 shrink overflow-y-auto border-l border-[var(--line)]">
          <PropsPanel deck={deck} cur={slide} sel={ids} onChange={changed} />
        </aside>
      </div>
      {help && <ShortcutHelp onClose={() => setHelp(false)} />}
      {polish && onPolishSend && <PolishSheet slides={polish} onSend={onPolishSend} onClose={() => setPolish(null)} />}
      {consistency && (
        <ConsistencyPanel
          key={consistency.auto?.version ?? -1}
          deck={deck}
          cur={slide}
          onChange={changed}
          onPick={pickSlide}
          onClose={() => setConsistency(null)}
          auto={consistency.auto}
          onUndo={() => {
            if (!deck.canUndo) return;
            deck.undo();
            changed();
          }}
        />
      )}
      {show != null && <Presenter deck={deck} start={show} onClose={() => setShow(null)} />}
      {practice != null && <PresenterView deck={deck} start={practice} onClose={() => setPractice(null)} />}
    </div>
  );
}
