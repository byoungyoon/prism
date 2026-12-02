// Keeping the PPTX canvas and the 총괄's 발표자료.pptx in step without losing either side's edits.
// Pure logic (no DOM, no Deck): the canvas takes a snapshot of the slides, and when the file changed
// while there were unsaved edits, plans the element-level merge (base = what both sides last agreed on,
// local = what the person sees, remote = the file now). The plan is applied to the remote deck by
// DeckPreview. Node-testable: scripts/test/pptxSync.test.mjs.
import type { Box, Shape, Slide } from "./model";

/** a shape as it is compared: the picture's object URL is per-load, so it is left out */
export type SnapShape = Omit<Shape, "image">;
export interface SnapSlide {
  path: string;
  background: string;
  shapes: SnapShape[];
}
export type Snap = SnapSlide[];

export type MergeOp =
  | { op: "box"; path: string; id: number; box: Box }
  | { op: "rot"; path: string; id: number; rot: number }
  | { op: "name"; path: string; id: number; name: string }
  | { op: "fill"; path: string; id: number; fill: string | null }
  | { op: "text"; path: string; id: number; text: string }
  | { op: "delete"; path: string; id: number }
  | { op: "add"; path: string; shape: SnapShape };

export interface MergePlan {
  ops: MergeOp[];
  /** shapes changed on both sides; the person's version won */
  conflicts: number;
}

export function snapshot(slides: Slide[]): Snap {
  return slides.map((s) => ({
    path: s.path,
    background: s.background,
    shapes: s.shapes.map(({ image: _image, ...rest }) => rest),
  }));
}

/** equal as plain data (both sides come from the same code, so the key order matches) */
export const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** true when the two snapshots show the same slides and shapes */
export const sameSnap = (a: Snap, b: Snap) => same(a, b);

const boxOf = (s: SnapShape): Box => ({ x: s.x, y: s.y, w: s.w, h: s.h });

/** the changes that turn shape `r` into shape `l` (only the properties the canvas can set) */
function propOps(path: string, r: SnapShape, l: SnapShape): MergeOp[] {
  const out: MergeOp[] = [];
  const id = l.id;
  if (!same(boxOf(r), boxOf(l))) out.push({ op: "box", path, id, box: boxOf(l) });
  if (r.rot !== l.rot) out.push({ op: "rot", path, id, rot: l.rot });
  if (r.name !== l.name) out.push({ op: "name", path, id, name: l.name });
  if (r.fill !== l.fill) out.push({ op: "fill", path, id, fill: l.fill });
  if (r.text !== l.text || !same(r.paras, l.paras)) out.push({ op: "text", path, id, text: l.text });
  return out;
}

/**
 * Merges the person's local edits into the file's version, shape by shape.
 * - only the local side changed a shape: the local change is kept;
 * - only the file changed it: the file's version stands (nothing to do);
 * - both changed it differently: a conflict, the local version wins for that shape.
 * Slide order and slide add/delete are not merged: the file's structure stands (the local structure
 * change is dropped), so the caller should tell the person when `conflicts` is set.
 */
export function planMerge(base: Snap, local: Snap, remote: Snap): MergePlan {
  const B = new Map(base.map((s) => [s.path, s] as const));
  const L = new Map(local.map((s) => [s.path, s] as const));
  const ops: MergeOp[] = [];
  let conflicts = 0;

  for (const r of remote) {
    const l = L.get(r.path);
    if (!l) continue; // a slide only the file has, or one the person deleted: the file's structure stands
    const b = B.get(r.path);
    const bShapes = new Map((b?.shapes ?? []).map((s) => [s.id, s] as const));
    const lShapes = new Map(l.shapes.map((s) => [s.id, s] as const));
    const rShapes = new Map(r.shapes.map((s) => [s.id, s] as const));
    const ids = new Set([...bShapes.keys(), ...lShapes.keys(), ...rShapes.keys()]);

    for (const id of ids) {
      const bs = bShapes.get(id);
      const ls = lShapes.get(id);
      const rs = rShapes.get(id);
      if (same(bs, ls)) continue; // the person did not touch it
      if (same(ls, rs)) continue; // both sides ended up the same
      if (!same(bs, rs)) conflicts++; // both changed it, differently
      // the local version wins
      if (ls && rs) ops.push(...propOps(r.path, rs, ls));
      else if (ls && !rs) ops.push({ op: "add", path: r.path, shape: ls });
      else if (!ls && rs) ops.push({ op: "delete", path: r.path, id });
    }
  }
  return { ops, conflicts };
}

/** true when the person changed anything since `base` (the file's version they last agreed on) */
export function hasLocalChanges(base: Snap, local: Snap): boolean {
  return !sameSnap(base, local);
}

/** how long to wait before save attempt `n` (1-based) after a failure: 1s, 2s, 4s, 8s, then 15s */
export function retryDelay(n: number): number {
  return Math.min(15000, 1000 * 2 ** Math.max(0, n - 1));
}

/** what a shape kind to create when an added shape has to be re-created on the file's deck */
export function addKind(s: SnapShape): "text" | "rect" | "ellipse" {
  if (s.kind === "text") return "text";
  return s.geom === "ellipse" ? "ellipse" : "rect";
}
