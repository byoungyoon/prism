// Figma-style board for a Deck: every slide is a frame stacked on an endless board. Wheel pans,
// ⌘/ctrl+wheel zooms, drags select, move (with snapping), resize (8 handles), draw and edit text.
// All edits go through the Deck: a drag only previews (ghost boxes) and writes once on release.
import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent as RDragEvent,
  type KeyboardEvent as RKeyboardEvent,
  type MouseEvent as RMouseEvent,
  type PointerEvent as RPointerEvent,
  type ReactNode,
} from "react";
import { FALLBACK_FONTS, findShape, EMU_PX, type Box, type Deck, type Slide } from "./model";
import { SlideView } from "./SlideView";
import { AdjustHandle } from "./ShapeGallery";
import { TableCellEditor, tableCellAt } from "./TablePanel";
import { hasStuff, imageBlob, inDesktopApp, isOutsideDrag, listenDesktopDrops, placeDrop, skippedNote, stuffFromDataTransfer, DROP_HINT, type DropStuff } from "./dropIn";
import {
  boardToScreen,
  boxFromPoints,
  boxToScreenRect,
  centerView,
  MAX_ZOOM,
  MIN_ZOOM,
  fitView,
  handlePoint,
  hitTop,
  layoutFrames,
  mapInto,
  marqueeIds,
  placeOf,
  pxPerEmu,
  resizeBox,
  roundBox,
  screenToBoard,
  snapMove,
  snapTol,
  unionBox,
  workArea,
  WORK,
  zoneAt,
  zoomAt,
  type Frame,
  type Guide,
  type Handle,
  type Tool,
  type View,
} from "./canvasMath";

export interface Selection {
  slide: number;
  ids: number[];
}

/** the text box being typed in; `fresh` = made by the text tool just now (empty ones are dropped) */
export interface Editing {
  slide: number;
  id: number;
  fresh?: boolean;
}

export interface CanvasApi {
  /** a shape's (or, with id null, a slide frame's) screen rectangle inside the canvas */
  boxToScreen(slideIndex: number, id: number | null): DOMRect | null;
  viewport: View;
}

export interface CanvasHandle {
  fit(): void;
  focusSlide(index: number): void;
  /** zooms by a factor around the middle of the canvas */
  zoomBy(factor: number): void;
  /** sets the zoom (1 = 100%) and centres the current slide */
  zoomTo(zoom: number): void;
  /** puts pictures in the middle of the current slide (the 사진 button) */
  insertPictures(files: File[]): Promise<void>;
  /** where the pointer is: a slide and a point on it or its work area (slide EMU), or null off the slides */
  pointerSpot(): { slide: number; x: number; y: number } | null;
}

export interface DeckCanvasProps {
  deck: Deck;
  onChange(): void;
  selection: Selection;
  onSelect(sel: Selection): void;
  editing: Editing | null;
  onEditing(e: Editing | null): void;
  tool: Tool;
  onTool(t: Tool): void;
  /** drawn above the canvas (agent cursors go here); pointer events pass through */
  overlay?: (api: CanvasApi) => ReactNode;
  /** a marquee was released on a slide: its rectangle in slide coordinates (EMU) */
  onRegionSelect?: (slide: number, box: Box) => void;
  /** 영역 지정 mode: a drag on empty space is a region (onRegionSelect), not a selection */
  regionMode?: boolean;
}

/** the operation in progress; the pointer handlers update it, release commits it */
type Op =
  | { kind: "pan" }
  | { kind: "move"; slide: number; moved: boolean; items: { id: number; box: Box }[]; delta: { x: number; y: number }; guides: Guide[] }
  | { kind: "resize"; slide: number; moved: boolean; handle: Handle; union: Box; items: { id: number; box: Box }[]; next: Box }
  | { kind: "marquee"; slide: number; moved: boolean; a: { x: number; y: number }; b: { x: number; y: number }; rect: Box }
  | { kind: "create"; slide: number; moved: boolean; tool: Exclude<Tool, "select">; a: { x: number; y: number }; b: { x: number; y: number } };

const DRAG_PX = 3;
const DEFAULT_SIZE = { w: 3000000, h: 1000000 };
const TOOL_KIND = { text: "text", rect: "rect", ellipse: "ellipse", line: "line" } as const;
const CURSOR: Record<Handle, string> = { n: "ns-resize", s: "ns-resize", e: "ew-resize", w: "ew-resize", ne: "nesw-resize", sw: "nesw-resize", nw: "nwse-resize", se: "nwse-resize" };
const HANDLES: Handle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];

export const DeckCanvas = forwardRef<CanvasHandle, DeckCanvasProps>(function DeckCanvas(props, ref) {
  const { deck, onChange, selection, onSelect, editing, onEditing, tool, onTool, overlay, onRegionSelect, regionMode } = props;
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [view, setView] = useState<View>({ panX: 0, panY: 0, zoom: 1 });
  const viewRef = useRef(view);
  viewRef.current = view;
  const [op, setOp] = useState<Op | null>(null);
  /** the table cell being typed in */
  const [cell, setCell] = useState<{ slide: number; id: number; r: number; c: number } | null>(null);
  const spaceRef = useRef(false);
  const [spaceDown, setSpaceDown] = useState(false);
  const fitted = useRef(false);
  const selectionRef = useRef(selection);
  selectionRef.current = selection;

  const slides: Slide[] = deck.slides();
  const frames = layoutFrames(slides.map((s) => ({ width: s.width, height: s.height })));
  const k = pxPerEmu(view);

  // ── viewport ──

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (fitted.current || !size.w || !size.h) return;
    fitted.current = true;
    setView(fitView(frames, size.w, size.h));
  });

  // wheel must be a non-passive native listener to stop the page from scrolling
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const sx = e.clientX - r.left;
      const sy = e.clientY - r.top;
      if (e.ctrlKey || e.metaKey) setView((v) => zoomAt(v, sx, sy, Math.exp(-e.deltaY * 0.003)));
      else if (e.shiftKey && !e.deltaX) setView((v) => ({ ...v, panX: v.panX - e.deltaY }));
      else setView((v) => ({ ...v, panX: v.panX - e.deltaX, panY: v.panY - e.deltaY }));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      fit: () => setView(fitView(frames, size.w, size.h)),
      focusSlide: (i: number) => {
        const f = frames[i];
        if (f) setView((v) => centerView(v, f, size.w, size.h));
      },
      zoomBy: (factor: number) => setView((v) => zoomAt(v, size.w / 2, size.h / 2, factor)),
      zoomTo: (zoom: number) => {
        const f = frames[selectionRef.current.slide] ?? frames[0];
        const z = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
        setView((v) => (f ? centerView({ ...v, zoom: z }, f, size.w, size.h) : { ...v, zoom: z }));
      },
      insertPictures: (files: File[]) => {
        // ⌘V with the pointer over a slide or its work area: there; else the current slide's middle
        const at = pointerRef.current;
        const f = at && zoneAt(framesRef.current, at.x, at.y);
        return f ? insertRef.current(files, f.index, { x: at.x - f.x, y: at.y - f.y }) : insertRef.current(files, selectionRef.current.slide);
      },
      pointerSpot: () => {
        const at = pointerRef.current;
        const f = at && zoneAt(framesRef.current, at.x, at.y);
        return f ? { slide: f.index, x: at.x - f.x, y: at.y - f.y } : null;
      },
    }),
    // frames are rebuilt each render; the size is what matters
    [frames.length, size.w, size.h, slides.map((s) => `${s.width}x${s.height}`).join()],
  );

  // ── pictures: drop, paste (⌘V) and the 사진 button all land here ──

  /** adds pictures to a slide (centered on `at`, slide EMU, or the slide's middle), one undo step, and selects them */
  const insertPictures = async (files: File[], slideIndex: number, at?: { x: number; y: number }) => {
    const imgs = imageFiles(files);
    const s = deck.slides()[slideIndex];
    if (!imgs.length || !s) return;
    const pics: Awaited<ReturnType<typeof readPicture>>[] = [];
    for (const f of imgs) {
      try {
        pics.push(await readPicture(f));
      } catch (err) {
        console.warn(err);
      }
    }
    if (!pics.length) return;
    const ids: number[] = [];
    deck.batch(() => {
      pics.forEach((p, i) => {
        // several at once: each a little lower-right of the last
        const off = i * 190500;
        const c = at ?? { x: s.width / 2, y: s.height / 2 };
        ids.push(deck.addPicture(slideIndex, p.bytes, p.ext, pictureBox(p, s, { x: c.x + off, y: c.y + off })));
      });
    });
    onChange();
    onTool("select");
    onSelect({ slide: slideIndex, ids });
    box.current?.focus({ preventScroll: true });
  };
  const insertRef = useRef(insertPictures);
  insertRef.current = insertPictures;

  const [dropOver, setDropOver] = useState(false);
  /** the last pointer position over the board (board units), for ⌘V */
  const pointerRef = useRef<{ x: number; y: number } | null>(null);
  const framesRef = useRef(frames);
  framesRef.current = frames;
  // ── drag and drop from outside (dropIn.ts): photos, text, .txt/.md, in the app and in a browser ──
  const [dropNote, setDropNote] = useState("");
  const dropStuffAt = async (p: { clientX: number; clientY: number }, read: () => Promise<DropStuff>) => {
    try {
      const stuff = await read();
      setDropNote(skippedNote(stuff.skipped));
      if (!hasStuff(stuff)) return;
      const b = toBoard(p);
      const f = zoneAt(framesRef.current, b.x, b.y);
      // dropped on a slide or its work area: right there; far beside the slides: the current slide's middle
      const slideIndex = f ? f.index : selectionRef.current.slide;
      const pics: Awaited<ReturnType<typeof readPicture>>[] = [];
      for (const img of stuff.images) pics.push(await readPicture(imageBlob(img)).catch(() => null as never));
      const ids = placeDrop(deck, slideIndex, f ? toSlide(f, b) : undefined, pics.filter(Boolean), stuff.texts, pictureBox);
      if (!ids.length) return;
      onChange();
      onTool("select");
      onSelect({ slide: slideIndex, ids });
      box.current?.focus({ preventScroll: true });
    } catch (err) {
      setDropNote(`끌어놓은 것을 넣지 못했어요: ${err instanceof Error ? err.message : String(err)}`);
    }
  };
  const dropRef = useRef(dropStuffAt);
  dropRef.current = dropStuffAt;
  useEffect(() => {
    if (!dropNote) return;
    const t = setTimeout(() => setDropNote(""), 4000);
    return () => clearTimeout(t);
  }, [dropNote]);
  const overCanvas = (p: { clientX: number; clientY: number } | null) => {
    const r = box.current?.getBoundingClientRect();
    return !!p && !!r && r.width > 0 && p.clientX >= r.left && p.clientX <= r.right && p.clientY >= r.top && p.clientY <= r.bottom;
  };
  // the desktop app: Tauri takes every drag from outside (HTML drop never comes), so listen to its events
  useEffect(
    () =>
      listenDesktopDrops({
        over: (p) => setDropOver(overCanvas(p)),
        drop: (p, read) => {
          setDropOver(false);
          if (overCanvas(p)) void dropRef.current(p, read);
        },
      }),
    [],
  );
  const onDragOver = (e: RDragEvent<HTMLDivElement>) => {
    if (!isOutsideDrag(Array.from(e.dataTransfer.types))) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    if (!dropOver) setDropOver(true);
  };
  const onDrop = (e: RDragEvent<HTMLDivElement>) => {
    if (!isOutsideDrag(Array.from(e.dataTransfer.types))) return;
    e.preventDefault();
    setDropOver(false);
    if (inDesktopApp()) return; // the window event above takes it
    const stuff = stuffFromDataTransfer(e.dataTransfer);
    void dropRef.current({ clientX: e.clientX, clientY: e.clientY }, () => stuff);
  };

  // ── geometry helpers ──

  const local = (e: { clientX: number; clientY: number }) => {
    const r = box.current!.getBoundingClientRect();
    return { sx: e.clientX - r.left, sy: e.clientY - r.top };
  };
  const toBoard = (e: { clientX: number; clientY: number }) => {
    const { sx, sy } = local(e);
    return screenToBoard(viewRef.current, sx, sy);
  };
  /** a board point as slide coordinates (EMU) of a frame */
  const toSlide = (f: Frame, b: { x: number; y: number }) => ({ x: b.x - f.x, y: b.y - f.y });

  /** the drag preview of the selected shapes (slide coordinates), or null when nothing is dragged */
  const ghostOf = (o: Op | null): Map<number, Box> | null => {
    if (!o || (o.kind !== "move" && o.kind !== "resize")) return null;
    const m = new Map<number, Box>();
    for (const it of o.items) {
      const b = o.kind === "move" ? { ...it.box, x: it.box.x + o.delta.x, y: it.box.y + o.delta.y } : mapInto(o.union, o.next, it.box);
      m.set(it.id, b);
    }
    return m;
  };
  const ghostOn = (slide: number) => (op && (op.kind === "move" || op.kind === "resize") && op.slide === slide ? ghostOf(op) : null);

  /** the box a shape is drawn at now: its drag preview if it has one */
  const boxNow = (slide: number, id: number): Box | null => {
    const s = slides[slide];
    if (!s) return null;
    const g = ghostOn(slide)?.get(id);
    if (g) return g;
    return findShape(s, id)?.shape ?? null;
  };

  const boxToScreen = (slideIndex: number, id: number | null): DOMRect | null => {
    const f = frames[slideIndex];
    if (!f) return null;
    let b: Box = f;
    if (id != null) {
      const sb = boxNow(slideIndex, id);
      if (sb) b = { x: f.x + sb.x, y: f.y + sb.y, w: sb.w, h: sb.h };
    }
    const r = boxToScreenRect(viewRef.current, b);
    return new DOMRect(r.x, r.y, r.w, r.h);
  };

  // ── pointer: one drag at a time, tracked on window so leaving the canvas is fine ──

  /** runs one drag: `step` turns the pointer into the next op; `end` commits the last one */
  const track = (first: Op, step: (e: PointerEvent, prev: Op) => Op, end: (last: Op) => void) => {
    let cur = first;
    setOp(first);
    const move = (e: PointerEvent) => {
      cur = step(e, cur);
      setOp(cur);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setOp(null);
      end(cur);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  /** the first screen point of a drag, as a board point */
  const startPoint = (e: { clientX: number; clientY: number }) => toBoard(e);

  const movedEnough = (e: { clientX: number; clientY: number }, from: { clientX: number; clientY: number }) => Math.hypot(e.clientX - from.clientX, e.clientY - from.clientY) > DRAG_PX;

  const beginPan = (e: RPointerEvent) => {
    const v0 = viewRef.current;
    const x0 = e.clientX;
    const y0 = e.clientY;
    const move = (ev: PointerEvent) => setView({ ...v0, panX: v0.panX + ev.clientX - x0, panY: v0.panY + ev.clientY - y0 });
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const onPointerDown = (e: RPointerEvent<HTMLDivElement>) => {
    box.current?.focus({ preventScroll: true });
    if (e.button === 1 || spaceRef.current) {
      e.preventDefault();
      beginPan(e);
      return;
    }
    if (e.button !== 0) return;
    const b = toBoard(e);
    // a slide or the work area around it (작업대): both are drawn, selected and dropped on alike
    const f = zoneAt(frames, b.x, b.y);
    const p = f ? toSlide(f, b) : null;

    if (tool !== "select") {
      if (!f || !p) return;
      beginCreate(e, f, p, tool);
      return;
    }
    if (!f || !p) {
      // empty board: clears the selection and pans
      if (!e.shiftKey) onSelect({ slide: selection.slide, ids: [] });
      beginPan(e);
      return;
    }
    const slide = slides[f.index];
    // 영역 지정: any drag on a slide picks a region (it never moves a shape)
    const hit = regionMode ? null : hitTop(slide, p.x, p.y);
    if (!hit) {
      // empty frame: marquee select on this slide
      const base = e.shiftKey && selection.slide === f.index ? selection.ids : [];
      if (!e.shiftKey || selection.slide !== f.index) onSelect({ slide: f.index, ids: [] });
      beginMarquee(e, f, p, base);
      return;
    }
    let ids = selection.slide === f.index ? selection.ids : [];
    if (e.shiftKey) {
      ids = ids.includes(hit.id) ? ids.filter((x) => x !== hit.id) : [...ids, hit.id];
      onSelect({ slide: f.index, ids });
      if (!ids.includes(hit.id)) return;
    } else if (!ids.includes(hit.id)) {
      ids = [hit.id];
      onSelect({ slide: f.index, ids });
    }
    beginMove(e, f, ids);
  };

  function beginCreate(e: RPointerEvent, f: Frame, p: { x: number; y: number }, t: Exclude<Tool, "select">) {
    const start = { x: p.x, y: p.y };
    const first: Op = { kind: "create", slide: f.index, moved: false, tool: t, a: start, b: start };
    track(
      first,
      (ev, prev) => {
        if (prev.kind !== "create") return prev;
        const q = toSlide(f, toBoard(ev));
        return { ...prev, b: q, moved: prev.moved || movedEnough(ev, e) };
      },
      (last) => {
        if (last.kind !== "create") return;
        const kind = last.tool.startsWith("shape:") ? last.tool.slice(6) : TOOL_KIND[last.tool as keyof typeof TOOL_KIND];
        // a line keeps its direction (a negative size is a flip); a click makes a level one
        const r =
          last.tool === "line"
            ? last.moved
              ? { x: Math.round(last.a.x), y: Math.round(last.a.y), w: Math.round(last.b.x - last.a.x), h: Math.round(last.b.y - last.a.y) }
              : { x: Math.round(last.a.x), y: Math.round(last.a.y), w: DEFAULT_SIZE.w, h: 0 }
            : last.moved
              ? roundBox(boxFromPoints(last.a, last.b))
              : roundBox({ x: last.a.x, y: last.a.y, ...DEFAULT_SIZE });
        const id = deck.addShape(f.index, kind, r, "");
        onChange();
        onSelect({ slide: f.index, ids: [id] });
        if (last.tool === "text") onEditing({ slide: f.index, id, fresh: true });
        onTool("select");
      },
    );
  }

  function beginMarquee(e: RPointerEvent, f: Frame, p: { x: number; y: number }, base: number[]) {
    const slide = slides[f.index];
    const first: Op = { kind: "marquee", slide: f.index, moved: false, a: p, b: p, rect: { x: p.x, y: p.y, w: 0, h: 0 } };
    track(
      first,
      (ev, prev) => {
        if (prev.kind !== "marquee") return prev;
        const q = toSlide(f, toBoard(ev));
        const rect = boxFromPoints(prev.a, q);
        if (!regionMode) onSelect({ slide: f.index, ids: [...base, ...marqueeIds(slide.shapes, rect).filter((id) => !base.includes(id))] });
        return { ...prev, b: q, rect, moved: prev.moved || movedEnough(ev, e) };
      },
      (last) => {
        if (regionMode && last.kind === "marquee" && last.moved) onRegionSelect?.(f.index, last.rect);
      },
    );
  }

  function beginMove(e: RPointerEvent, f: Frame, ids: number[]) {
    const slide = slides[f.index];
    const items = slide.shapes.filter((s) => ids.includes(s.id)).map((s) => ({ id: s.id, box: { x: s.x, y: s.y, w: s.w, h: s.h } }));
    if (!items.length) return;
    const union = unionBox(items.map((i) => i.box))!;
    const others = slide.shapes.filter((s) => !ids.includes(s.id)).map((s) => ({ x: s.x, y: s.y, w: s.w, h: s.h }));
    const start = startPoint(e);
    const first: Op = { kind: "move", slide: f.index, moved: false, items, delta: { x: 0, y: 0 }, guides: [] };
    track(
      first,
      (ev, prev) => {
        if (prev.kind !== "move") return prev;
        const now = toBoard(ev);
        let dx = now.x - start.x;
        let dy = now.y - start.y;
        if (ev.shiftKey) {
          if (Math.abs(dx) >= Math.abs(dy)) dy = 0;
          else dx = 0;
        }
        const moving = { x: union.x + dx, y: union.y + dy, w: union.w, h: union.h };
        const snap = snapMove(moving, others, slide, snapTol(viewRef.current));
        const moved = prev.moved || movedEnough(ev, e);
        return { ...prev, moved, delta: { x: dx + snap.dx, y: dy + snap.dy }, guides: moved ? snap.guides : [] };
      },
      (last) => {
        if (last.kind !== "move" || !last.moved) return;
        const { x, y } = last.delta;
        deck.batch(() => {
          for (const it of last.items) deck.setBox(f.index, it.id, roundBox({ ...it.box, x: it.box.x + x, y: it.box.y + y }));
        });
        onChange();
      },
    );
  }

  function beginResize(e: RPointerEvent, handle: Handle) {
    const f = frames[selection.slide];
    const slide = slides[selection.slide];
    if (!f || !slide) return;
    const items = slide.shapes.filter((s) => selection.ids.includes(s.id)).map((s) => ({ id: s.id, box: { x: s.x, y: s.y, w: s.w, h: s.h } }));
    const union = unionBox(items.map((i) => i.box));
    if (!union) return;
    const start = startPoint(e);
    const first: Op = { kind: "resize", slide: selection.slide, moved: false, handle, union, items, next: union };
    track(
      first,
      (ev, prev) => {
        if (prev.kind !== "resize") return prev;
        const now = toBoard(ev);
        const next = resizeBox(union, handle, now.x - start.x, now.y - start.y, ev.shiftKey);
        return { ...prev, next, moved: prev.moved || movedEnough(ev, e) };
      },
      (last) => {
        if (last.kind !== "resize" || !last.moved) return;
        deck.batch(() => {
          for (const it of last.items) deck.setBox(selection.slide, it.id, roundBox(mapInto(last.union, last.next, it.box)));
        });
        onChange();
      },
    );
  }

  const onDoubleClick = (e: RMouseEvent<HTMLDivElement>) => {
    const b = toBoard(e);
    const f = zoneAt(frames, b.x, b.y);
    if (!f || tool !== "select") return;
    const hit = hitTop(slides[f.index], b.x - f.x, b.y - f.y);
    if (hit && hit.textable && (hit.kind === "text" || hit.kind === "shape")) {
      onSelect({ slide: f.index, ids: [hit.id] });
      onEditing({ slide: f.index, id: hit.id });
    } else if (hit?.kind === "table") {
      const at = tableCellAt(hit, b.x - f.x, b.y - f.y);
      onSelect({ slide: f.index, ids: [hit.id] });
      if (at) setCell({ slide: f.index, id: hit.id, ...at });
    }
  };

  // ── keyboard: Space held = pan. Every other shortcut is read by DeckEditor (see keymap.ts), so it
  // also works after a click on the tool bar or the layers list, not only while the board has focus ──

  const onKeyDown = (e: RKeyboardEvent<HTMLDivElement>) => {
    if (e.target !== box.current || e.code !== "Space") return;
    spaceRef.current = true;
    setSpaceDown(true);
    e.preventDefault();
  };

  // ── render ──

  const selFrame = frames[selection.slide];
  const selSlide = slides[selection.slide];
  const selBoxes = selSlide && selFrame && tool === "select" && !editing ? selection.ids.map((id) => boxNow(selection.slide, id)).filter((b): b is Box => !!b) : [];
  const selUnion = unionBox(selBoxes);
  const selScreen = selUnion && selFrame ? boxToScreenRect(view, { x: selFrame.x + selUnion.x, y: selFrame.y + selUnion.y, w: selUnion.w, h: selUnion.h }) : null;
  const marquee = op?.kind === "marquee" && op.moved && selFrame ? op.rect : null;
  const create = op?.kind === "create" && op.moved ? boxFromPoints(op.a, op.b) : null;
  const cellTarget = cell ? slides[cell.slide]?.shapes.find((s) => s.id === cell.id && s.tableInfo) ?? null : null;
  const editTarget = editing ? slides[editing.slide]?.shapes.find((s) => s.id === editing.id) ?? null : null;
  const guides = op?.kind === "move" ? op.guides : [];

  const frameBox = (f: Box): Box => boxToScreenRect(view, f);
  const dropFrame = (r: Box) => r.x + r.w < 0 || r.y + r.h < 0 || r.x > size.w || r.y > size.h;

  return (
    <div
      ref={box}
      tabIndex={0}
      className="relative size-full select-none overflow-hidden bg-[#e9e4dc] outline-none"
      style={{ cursor: spaceDown ? "grab" : tool === "select" ? undefined : "crosshair" }}
      onPointerDown={onPointerDown}
      onPointerMove={(e) => {
        pointerRef.current = toBoard(e);
      }}
      onPointerLeave={() => {
        pointerRef.current = null;
      }}
      onDoubleClick={onDoubleClick}
      onDragOver={onDragOver}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropOver(false);
      }}
      onDrop={onDrop}
      onKeyDown={onKeyDown}
      onKeyUp={(e) => {
        if (e.code === "Space") {
          spaceRef.current = false;
          setSpaceDown(false);
        }
      }}
      onBlur={() => {
        spaceRef.current = false;
        setSpaceDown(false);
      }}
    >
      {frames.map((f) => {
        const r = frameBox(f);
        const wa = frameBox(workArea(f));
        if (dropFrame(wa)) return null;
        const active = f.index === selection.slide;
        const g = ghostOn(f.index);
        const sl = slides[f.index];
        // anything (or its drag preview) off the slide: drawn faded on the work area, under the slide
        const outside = !!g || sl.shapes.some((s) => placeOf(s, sl) !== "in");
        return (
          <div key={f.index}>
            <div
              className="pointer-events-none absolute rounded-md"
              style={{ ...rectStyle(wa), background: active ? "rgba(255,255,255,0.28)" : "rgba(255,255,255,0.14)", outline: "1px dashed rgba(60,50,40,0.16)", outlineOffset: -1 }}
            >
              {active && k * f.h > 80 && (
                <span className="absolute bottom-1.5 left-2 whitespace-nowrap text-[10px] text-[var(--done)]">작업대 · 슬라이드 밖은 발표·내보내기에 안 나와요</span>
              )}
            </div>
            {outside && (
              <div className="pointer-events-none absolute" style={{ ...rectStyle(wa), opacity: 0.42 }} data-workarea={f.index}>
                {/* same 100%-then-scale layout as the slide itself, so the faded copy breaks lines identically.
                    The layer spans the whole work area and the slide sits inside it: WebKit (the Mac app)
                    clips what lies left of or above a scaled layer, so nothing here is at a negative spot */}
                <div
                  className="absolute top-0 left-0 origin-top-left"
                  style={{ width: (f.w * (1 + 2 * WORK)) / EMU_PX, height: (f.h * (1 + 2 * WORK)) / EMU_PX, transform: `scale(${view.zoom})` }}
                >
                  <div className="absolute" style={{ left: (f.w * WORK) / EMU_PX, top: (f.h * WORK) / EMU_PX, width: f.w / EMU_PX, height: f.h / EMU_PX }}>
                    <SlideView slide={sl} scale={1 / EMU_PX} ghost={g} editing={editing?.slide === f.index ? editing.id : null} bare />
                  </div>
                </div>
              </div>
            )}
          <div className="absolute" style={{ left: r.x, top: r.y, width: r.w, height: r.h }}>
            <div className="pointer-events-none absolute -top-5 left-0 whitespace-nowrap text-[11px]" style={{ color: active ? "var(--text)" : "var(--done)", fontWeight: active ? 600 : 400 }}>
              {`슬라이드 ${f.index + 1}`}
            </div>
            <div
              className="absolute inset-0 overflow-hidden bg-white"
              style={{ boxShadow: active ? "0 0 0 2px var(--navy)" : "0 1px 4px rgba(0,0,0,0.12)" }}
            >
              {/* laid out once at 100% and scaled as a picture: every zoom shows the same line breaks
                  and proportions (only the size changes), and zooming doesn't re-lay the text out */}
              <div className="absolute top-0 left-0 origin-top-left" style={{ width: f.w / EMU_PX, height: f.h / EMU_PX, transform: `scale(${view.zoom})` }}>
                <SlideView slide={sl} scale={1 / EMU_PX} ghost={g} editing={editing?.slide === f.index ? editing.id : null} />
              </div>
            </div>
          </div>
          </div>
        );
      })}

      {guides.map((g, i) => {
        const f = frames[selection.slide];
        if (!f) return null;
        const p = boardToScreen(view, f.x + (g.axis === "x" ? g.at : 0), f.y + (g.axis === "y" ? g.at : 0));
        const style: CSSProperties =
          g.axis === "x"
            ? { left: p.x, top: 0, width: 1, height: size.h }
            : { left: 0, top: p.y, width: size.w, height: 1 };
        return <div key={i} className="pointer-events-none absolute" style={{ ...style, background: "var(--amber)" }} />;
      })}

      {selScreen &&
        selFrame &&
        selBoxes.map((b, i) => {
          const r = boxToScreenRect(view, { x: selFrame.x + b.x, y: selFrame.y + b.y, w: b.w, h: b.h });
          return (
            <div
              key={i}
              className="pointer-events-none absolute"
              style={{ left: r.x, top: r.y, width: r.w, height: r.h, outline: "1.5px solid var(--navy)", outlineOffset: -1 }}
            />
          );
        })}

      {selScreen &&
        !op &&
        HANDLES.map((h) => {
          const p = handlePoint(selScreen, h);
          return (
            <div
              key={h}
              data-handle={h}
              className="absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-[2px] border"
              style={{ left: p.x, top: p.y, cursor: CURSOR[h], background: "#fff", borderColor: "var(--navy)" }}
              onPointerDown={(e) => {
                e.stopPropagation();
                if (e.button === 0) beginResize(e, h);
              }}
            />
          );
        })}

      {selScreen && !op && selection.ids.length === 1 && selSlide && (() => {
        // the yellow handle of a selected preset shape (ShapeGallery)
        const s = selSlide.shapes.find((x) => x.id === selection.ids[0]);
        return s && s.kind === "shape" ? (
          <AdjustHandle
            key={`${selection.slide}:${s.id}`}
            shape={s}
            rect={selScreen}
            onCommit={(adj) => {
              deck.setAdj(selection.slide, s.id, adj);
              onChange();
            }}
          />
        ) : null;
      })()}

      {marquee && selFrame && (
        <div
          className="pointer-events-none absolute"
          style={{
            ...rectStyle(boxToScreenRect(view, { x: selFrame.x + marquee.x, y: selFrame.y + marquee.y, w: marquee.w, h: marquee.h })),
            border: "1px solid var(--navy)",
            background: "rgba(var(--navy-rgb),0.08)",
          }}
        />
      )}
      {create && op?.kind === "create" && (
        <div
          className="pointer-events-none absolute"
          style={{
            ...rectStyle(boxToScreenRect(view, { x: frames[op.slide].x + create.x, y: frames[op.slide].y + create.y, w: create.w, h: create.h })),
            border: "1px dashed var(--navy)",
          }}
        />
      )}

      {editing && editTarget && frames[editing.slide] && (
        <TextEditor
          key={`${editing.slide}:${editing.id}`}
          initial={editTarget.text}
          rect={boxToScreenRect(view, { x: frames[editing.slide].x + editTarget.x, y: frames[editing.slide].y + editTarget.y, w: editTarget.w, h: editTarget.h })}
          fontPx={Math.max(1, (editTarget.paras[0]?.runs[0]?.size ?? 18) * 12700 * k)}
          inset={editTarget.inset.map((n) => n * k) as [number, number, number, number]}
          align={editTarget.paras[0]?.align ?? "l"}
          color={editTarget.paras[0]?.runs[0]?.color ?? "#2b2520"}
          onDone={(text) => {
            if (!text && editing.fresh) {
              // a text box made and left empty is dropped, as in Figma
              deck.deleteShapes(editing.slide, [editing.id]);
              onChange();
            } else if (text !== editTarget.text) {
              deck.setText(editing.slide, editing.id, text);
              onChange();
            }
            onEditing(null);
          }}
        />
      )}

      {cell && cellTarget && frames[cell.slide] && (
        <TableCellEditor
          key={`${cell.slide}:${cell.id}:${cell.r}:${cell.c}`}
          deck={deck}
          slide={cell.slide}
          shape={cellTarget}
          r={cell.r}
          c={cell.c}
          k={k}
          table={boxToScreenRect(view, { x: frames[cell.slide].x + cellTarget.x, y: frames[cell.slide].y + cellTarget.y, w: cellTarget.w, h: cellTarget.h })}
          onMove={(r, c) => (setCell({ ...cell, r, c }), onChange())}
          onDone={() => (setCell(null), onChange())}
        />
      )}

      {dropOver && (
        <div className="pointer-events-none absolute inset-2 grid place-items-center rounded-lg border-2 border-dashed border-[var(--navy)] bg-[rgba(var(--navy-rgb),0.06)]">
          <span className="rounded-md bg-white/90 px-3 py-1.5 text-[12px] text-[var(--text)] shadow">{DROP_HINT}</span>
        </div>
      )}
      {dropNote && (
        <div role="status" className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 rounded-md bg-white/95 px-3 py-1.5 text-[12px] text-[var(--text)] shadow">
          {dropNote}
        </div>
      )}

      {overlay && <div className="pointer-events-none absolute inset-0">{overlay({ boxToScreen, viewport: view })}</div>}

      {!size.w && <div className="absolute inset-0 grid place-items-center text-[12px] text-[var(--done)]">캔버스 준비 중…</div>}
    </div>
  );
});

/** image files among dropped/pasted items */
export const imageFiles = (list: FileList | File[] | null | undefined): File[] => Array.from(list ?? []).filter((f) => f.type.startsWith("image/"));

/**
 * an image file as bytes PowerPoint and Keynote both read: png/jpeg/gif as they are, anything else
 * (webp, bmp, avif…) redrawn to png. Also its pixel size.
 */
export async function readPicture(file: Blob): Promise<{ bytes: Uint8Array; ext: "png" | "jpeg" | "gif"; w: number; h: number }> {
  const bmp = await createImageBitmap(file).catch(() => {
    throw new Error("이 사진은 읽을 수 없어요");
  });
  const w = bmp.width;
  const h = bmp.height;
  const keep = ({ "image/png": "png", "image/jpeg": "jpeg", "image/gif": "gif" } as const)[file.type as "image/png"];
  if (keep) {
    bmp.close();
    return { bytes: new Uint8Array(await file.arrayBuffer()), ext: keep, w, h };
  }
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  c.getContext("2d")!.drawImage(bmp, 0, 0);
  bmp.close();
  const png = await new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error("사진을 png로 바꾸지 못했어요"))), "image/png"));
  return { bytes: new Uint8Array(await png.arrayBuffer()), ext: "png", w, h };
}

/** a picture's box: its own ratio, at most 60% of the slide (and no bigger than its pixels), centered on a point, kept on the slide (unless the point is off it) */
export function pictureBox(px: { w: number; h: number }, slide: { width: number; height: number }, at?: { x: number; y: number }): Box {
  const w0 = Math.max(1, px.w) * EMU_PX;
  const h0 = Math.max(1, px.h) * EMU_PX;
  const s = Math.min(1, (slide.width * 0.6) / w0, (slide.height * 0.6) / h0);
  const w = w0 * s;
  const h = h0 * s;
  const cx = at?.x ?? slide.width / 2;
  const cy = at?.y ?? slide.height / 2;
  // dropped on the work area (작업대): stays there, as dropped
  if (cx < 0 || cy < 0 || cx > slide.width || cy > slide.height) return roundBox({ x: cx - w / 2, y: cy - h / 2, w, h });
  const x = Math.max(0, Math.min(slide.width - w, cx - w / 2));
  const y = Math.max(0, Math.min(slide.height - h, cy - h / 2));
  return roundBox({ x, y, w, h });
}

function rectStyle(r: Box): CSSProperties {
  return { left: r.x, top: r.y, width: r.w, height: r.h };
}

/** the text box's own editor: an overlay textarea over the box, IME-safe (Enter during composition is ignored) */
function TextEditor({
  initial,
  rect,
  fontPx,
  inset,
  align,
  color,
  onDone,
}: {
  initial: string;
  rect: Box;
  fontPx: number;
  /** the box's text insets (l, t, r, b) in screen px, so the text stays where the slide drew it */
  inset: [number, number, number, number];
  align: "l" | "ctr" | "r" | "just";
  color: string;
  onDone(text: string): void;
}) {
  const [v, setV] = useState(initial);
  const finished = useRef(false);
  const ta = useRef<HTMLTextAreaElement>(null);
  // the caret starts after the text (WebKit would put it in front), so typing adds to the end
  useEffect(() => {
    const el = ta.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);
  const finish = (text: string) => {
    if (finished.current) return;
    finished.current = true;
    onDone(text);
  };
  return (
    <textarea
      ref={ta}
      autoFocus
      value={v}
      spellCheck={false}
      onChange={(e) => setV(e.target.value)}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Escape" || ((e.metaKey || e.ctrlKey) && e.key === "Enter")) {
          e.preventDefault();
          finish(v);
        }
      }}
      onBlur={() => finish(v)}
      className="pointer-events-auto absolute box-border resize-none border-0 bg-white/95 outline-none"
      style={{
        left: rect.x,
        top: rect.y,
        // the frame is a screen-px outline (same at every zoom); the text sits at the box's insets
        boxShadow: "0 0 0 1px var(--navy)",
        padding: `${inset[1]}px ${inset[2]}px ${inset[3]}px ${inset[0]}px`,
        width: Math.max(rect.w, 40),
        height: Math.max(rect.h, fontPx * 1.2 + inset[1] + inset[3]),
        fontSize: fontPx,
        lineHeight: 1.2,
        fontFamily: FALLBACK_FONTS,
        color,
        textAlign: align === "ctr" ? "center" : align === "r" ? "right" : align === "just" ? "justify" : "left",
        whiteSpace: "pre-wrap",
        wordBreak: "keep-all",
      }}
    />
  );
}
