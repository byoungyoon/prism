// The AI's deck, live (pure logic, no DOM; node-testable: scripts/test/liveDeck.test.mjs).
// While an AI works, Prism sends a copy of its open deck after each change (`deck-live://update`,
// src-tauri/src/live_deck.rs). The editing screen shows it right away: new slides and shapes appear
// one by one, the view follows the slide the AI is on, and what changed is outlined for a moment.
// The person's own edits are kept: the copy is merged under them element by element (sync.ts), with
// the AI's previous copy as the base, so only what the AI changed comes in.
import type { DeckLiveEvent, EngineCall } from "../lib/api";
import { EMU_PT, type Slide } from "../engines/pptx/model.ts";
import { idsOf, num, obj, slideOf } from "../engines/locate.ts";
import { same, snapshot } from "../engines/pptx/sync.ts";

/** a copy for this screen: same project, made in the 총괄's own folder, of this tab's file (or a deck not saved yet) */
export function acceptsLive(ev: DeckLiveEvent, projectId: string | null, file: string): boolean {
  if (!projectId || ev.projectId !== projectId || !ev.lead) return false;
  return ev.doc == null || ev.doc === file;
}

/** shapes on `next` that are new or different from the same slide in `prev` (matched by slide path) */
export function changedShapes(prev: Slide[] | null, next: Slide, prevAt?: number): number[] {
  const before = prev?.find((s) => s.path === next.path) ?? (prevAt != null ? prev?.[prevAt] : undefined);
  const old = new Map((before ? snapshot([before])[0].shapes : []).map((s) => [s.id, s] as const));
  return snapshot([next])[0]
    .shapes.filter((s) => !same(old.get(s.id), s))
    .map((s) => s.id);
}

/** where the screen should look after a live copy: the AI's slide (else the first changed one) and what to outline there */
export function liveFocus(prev: Slide[] | null, next: Slide[], ev: Pick<DeckLiveEvent, "slide" | "shapes">): { slide: number; ids: number[] } | null {
  const changedSlides = next.map((s, i) => (prev && !prev.some((p) => p.path === s.path) ? i : changedShapes(prev, s).length ? i : -1)).filter((i) => i >= 0);
  let slide = ev.slide != null && ev.slide < next.length ? ev.slide : changedSlides[0];
  if (slide == null) return null;
  slide = Math.max(0, Math.min(slide, next.length - 1));
  const ids = changedShapes(prev, next[slide]);
  const known = new Set(next[slide].shapes.map((s) => s.id));
  for (const id of ev.shapes ?? []) if (known.has(id) && !ids.includes(id)) ids.push(id);
  // nothing changed on the AI's slide and the slide was already there: nothing to show
  if (!ids.length && !changedSlides.includes(slide)) return null;
  return { slide, ids };
}

/** the inner command of run_command/batch, or the tool itself */
function unwrap(call: EngineCall): { name: string; args: Record<string, unknown> } {
  const input = obj(call.input);
  if (call.tool === "run_command") return { name: String(input.command ?? ""), args: obj(input.params) };
  if (call.tool === "batch") {
    const cmds = Array.isArray(input.commands) ? input.commands.map(obj) : [];
    const first = cmds.find((c) => c.command);
    if (first) return { name: String(first.command), args: obj(first.params) };
  }
  return { name: call.tool, args: input };
}

/** what a cursor should point at for an AI call, in slide terms: slide index plus a shape id or a box (EMU) */
export interface CallTarget {
  slide: number;
  id: number | null;
  /** a place given in the call (add_shape x/y/w/h, in points), as EMU on the slide */
  box: { x: number; y: number; w: number; h: number } | null;
}

/**
 * Where an AI call lands. Slide: the call's own (index/slide), else the slide holding the shape it
 * names, else the slide that AI was last seen on (`aiSlide`, from the live copies), else 0. A new
 * slide goes after the AI's slide. Points (x, y, w, h) in the call become a box on that slide.
 */
export function callTarget(call: EngineCall, slides: Slide[], aiSlide: number | undefined): CallTarget {
  const { name, args } = unwrap(call);
  const id = idsOf(args)[0] ?? null;
  let slide = slideOf(args);
  if (slide == null && id != null) {
    const found = slides.findIndex((s) => s.shapes.some((sh) => sh.id === id));
    if (found >= 0) slide = found;
  }
  const newSlide = /(^|[._])(add_slide|new|duplicate)$|^slide\.(new|add|duplicate)/.test(name) || name === "add_slide";
  if (slide == null) slide = aiSlide != null ? aiSlide + (newSlide ? 1 : 0) : 0;
  slide = Math.max(0, Math.min(slide, Math.max(0, slides.length - 1)));
  const x = num(args.x) ?? num(args.left);
  const y = num(args.y) ?? num(args.top);
  let box: CallTarget["box"] = null;
  if (x != null && y != null) {
    const w = num(args.w) ?? num(args.width) ?? 0;
    const h = num(args.h) ?? num(args.height) ?? 0;
    box = { x: x * EMU_PT, y: y * EMU_PT, w: w * EMU_PT, h: h * EMU_PT };
  }
  return { slide, id: box ? null : id, box };
}

/** a box on a slide (EMU) → screen, given the slide frame on screen and the slide size (EMU) */
export function boxOnFrame(frame: { left: number; top: number; width: number; height: number }, size: { width: number; height: number }, b: { x: number; y: number; w: number; h: number }) {
  const sx = frame.width / size.width;
  const sy = frame.height / size.height;
  return { x: frame.left + b.x * sx, y: frame.top + b.y * sy, w: Math.max(2, b.w * sx), h: Math.max(2, b.h * sy) };
}
