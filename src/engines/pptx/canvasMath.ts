// Pure geometry for the PPTX canvas: where slides sit on the board, screen ↔ board conversion,
// hit testing, marquee, resize handles and snapping. No DOM, no React: tested in scripts/test.
//
// Board units are EMU (the model's units). The view maps board → screen with one zoom factor:
// screen px = panX + emu × zoom / EMU_PX. zoom 1 = 100% (1 CSS px = 9525 EMU).
import { EMU_PX, type Box, type Shape, type Slide } from "./model.ts";

export type Handle = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";
/** "shape:<prst>" draws a preset shape picked in the gallery (ShapeGallery) */
export type Tool = "select" | "text" | "rect" | "ellipse" | "line" | `shape:${string}`;

/** screen px of the board's origin, and screen px per CSS px */
export interface View {
  panX: number;
  panY: number;
  zoom: number;
}

export interface Frame extends Box {
  index: number;
}

/** a snap line in one slide's EMU coordinates: x = vertical line, y = horizontal line */
export interface Guide {
  axis: "x" | "y";
  at: number;
}

export const MIN_ZOOM = 0.05;
export const MAX_ZOOM = 8;
/** gap between slide frames on the board: 120 px at 100% (the frame name above each slide stays clear when zoomed out) */
export const FRAME_GAP = 120 * EMU_PX;
/**
 * the work area (작업대) around each slide, as a share of its size on every side: shapes may sit there
 * (made, dropped, moved, resized) and are kept in the file, but they are not part of the slide —
 * shows, PDFs and thumbnails clip to the slide. Frames are spaced so neighbours' work areas never overlap.
 */
export const WORK = 0.5;
/** how close (screen px) an edge must be to snap */
export const SNAP_PX = 6;
/** the smallest a shape may get: 1 px */
export const MIN_EMU = EMU_PX;

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** EMU per screen px at this zoom (the inverse of `pxPerEmu`) */
export const pxPerEmu = (view: View) => view.zoom / EMU_PX;

/** stacks slide frames top to bottom at x = 0; index i ↔ slide i. Between two slides: both work areas and the gap */
export function layoutFrames(sizes: { width: number; height: number }[], gap = FRAME_GAP): Frame[] {
  let y = 0;
  return sizes.map((s, index) => {
    if (index) y += s.height * WORK;
    const f = { index, x: 0, y, w: s.width, h: s.height };
    y += s.height * (1 + WORK) + gap;
    return f;
  });
}

/** a frame with its work area around it (board units) */
export function workArea(f: Box): Box {
  return { x: f.x - f.w * WORK, y: f.y - f.h * WORK, w: f.w * (1 + 2 * WORK), h: f.h * (1 + 2 * WORK) };
}

/** the frame whose slide or work area holds a board point (the slide itself first) */
export function zoneAt(frames: Frame[], bx: number, by: number): Frame | undefined {
  return frameAt(frames, bx, by) ?? frames.find((f) => contains(workArea(f), bx, by));
}

/**
 * where a shape (slide coordinates) sits: "in" the slide, on its "edge" (partly outside, clipped
 * when shown) or "out" on the work area (never shown)
 */
export function placeOf(b: Box, slide: { width: number; height: number }): "in" | "edge" | "out" {
  if (b.x >= 0 && b.y >= 0 && b.x + b.w <= slide.width && b.y + b.h <= slide.height) return "in";
  if (b.x >= slide.width || b.y >= slide.height || b.x + b.w <= 0 || b.y + b.h <= 0) return "out";
  return "edge";
}

export function boardToScreen(view: View, bx: number, by: number): { x: number; y: number } {
  const k = pxPerEmu(view);
  return { x: view.panX + bx * k, y: view.panY + by * k };
}

export function screenToBoard(view: View, sx: number, sy: number): { x: number; y: number } {
  const k = pxPerEmu(view);
  return { x: (sx - view.panX) / k, y: (sy - view.panY) / k };
}

/** a board box as a screen rectangle (left, top, width, height in px) */
export function boxToScreenRect(view: View, b: Box): Box {
  const p = boardToScreen(view, b.x, b.y);
  const k = pxPerEmu(view);
  return { x: p.x, y: p.y, w: b.w * k, h: b.h * k };
}

/** zooms by `factor` keeping the board point under the screen point (sx, sy) still */
export function zoomAt(view: View, sx: number, sy: number, factor: number): View {
  const zoom = clamp(view.zoom * factor, MIN_ZOOM, MAX_ZOOM);
  const r = zoom / view.zoom;
  return { zoom, panX: sx - (sx - view.panX) * r, panY: sy - (sy - view.panY) * r };
}

/** the view that shows every frame, centred, in a viewport of cw × ch px */
export function fitView(frames: Frame[], cw: number, ch: number, pad = 48): View {
  if (!frames.length || cw <= 0 || ch <= 0) return { panX: 0, panY: 0, zoom: 1 };
  const u = unionBox(frames) ?? { x: 0, y: 0, w: EMU_PX, h: EMU_PX };
  const zoom = clamp(Math.min((cw - pad * 2) / (u.w / EMU_PX), (ch - pad * 2) / (u.h / EMU_PX)), MIN_ZOOM, 1.5);
  const k = zoom / EMU_PX;
  return { zoom, panX: cw / 2 - (u.x + u.w / 2) * k, panY: ch / 2 - (u.y + u.h / 2) * k };
}

/** the view that centres one frame, keeping the zoom */
export function centerView(view: View, frame: Box, cw: number, ch: number): View {
  const k = pxPerEmu(view);
  return { ...view, panX: cw / 2 - (frame.x + frame.w / 2) * k, panY: ch / 2 - (frame.y + frame.h / 2) * k };
}

export function frameAt(frames: Frame[], bx: number, by: number): Frame | undefined {
  return frames.find((f) => bx >= f.x && bx <= f.x + f.w && by >= f.y && by <= f.y + f.h);
}

export function contains(b: Box, x: number, y: number): boolean {
  return x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h;
}

/** the top-most top-level shape under a point given in slide coordinates (bounding boxes only) */
export function hitTop(slide: Slide, x: number, y: number): Shape | null {
  for (let i = slide.shapes.length - 1; i >= 0; i--) {
    const s = slide.shapes[i];
    if (contains(s, x, y)) return s;
  }
  return null;
}

export function intersects(a: Box, b: Box): boolean {
  return a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h;
}

/** ids of the shapes whose boxes touch a rectangle (slide coordinates) */
export function marqueeIds(shapes: Shape[], rect: Box): number[] {
  return shapes.filter((s) => intersects(s, rect)).map((s) => s.id);
}

/** normalises a drag between two points into a box */
export function boxFromPoints(a: { x: number; y: number }, b: { x: number; y: number }): Box {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) };
}

export function unionBox(boxes: Box[]): Box | null {
  if (!boxes.length) return null;
  const x0 = Math.min(...boxes.map((b) => b.x));
  const y0 = Math.min(...boxes.map((b) => b.y));
  const x1 = Math.max(...boxes.map((b) => b.x + b.w));
  const y1 = Math.max(...boxes.map((b) => b.y + b.h));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** where a handle sits on a box */
export function handlePoint(b: Box, h: Handle): { x: number; y: number } {
  const x = h.includes("w") ? b.x : h.includes("e") ? b.x + b.w : b.x + b.w / 2;
  const y = h.includes("n") ? b.y : h.includes("s") ? b.y + b.h : b.y + b.h / 2;
  return { x, y };
}

/**
 * the box after dragging `h` by (dx, dy) (EMU). Edges that the handle doesn't touch stay put.
 * Corners with keepRatio scale by the larger relative change, anchored on the opposite corner.
 */
export function resizeBox(b: Box, h: Handle, dx: number, dy: number, keepRatio = false): Box {
  const left = h.includes("w");
  const right = h.includes("e");
  const top = h.includes("n");
  const bottom = h.includes("s");
  let x = b.x;
  let y = b.y;
  let w = b.w;
  let hh = b.h;
  if (left) {
    x = b.x + dx;
    w = b.w - dx;
  } else if (right) {
    w = b.w + dx;
  }
  if (top) {
    y = b.y + dy;
    hh = b.h - dy;
  } else if (bottom) {
    hh = b.h + dy;
  }
  if (keepRatio && left !== right && top !== bottom && b.w > 0 && b.h > 0) {
    const sw = w / b.w;
    const sh = hh / b.h;
    const s = Math.abs(dx) >= Math.abs(dy) ? sw : sh;
    const nw = b.w * s;
    const nh = b.h * s;
    x = left ? b.x + b.w - nw : b.x;
    y = top ? b.y + b.h - nh : b.y;
    w = nw;
    hh = nh;
  }
  if (w < MIN_EMU) {
    if (left) x = b.x + b.w - MIN_EMU;
    w = MIN_EMU;
  }
  if (hh < MIN_EMU) {
    if (top) y = b.y + b.h - MIN_EMU;
    hh = MIN_EMU;
  }
  return { x, y, w, h: hh };
}

/**
 * maps a shape's box when its group box goes from `from` to `to`: positions scale about the
 * group's origin, so members keep their relative layout
 */
export function mapInto(from: Box, to: Box, b: Box): Box {
  const sx = from.w > 0 ? to.w / from.w : 1;
  const sy = from.h > 0 ? to.h / from.h : 1;
  return { x: to.x + (b.x - from.x) * sx, y: to.y + (b.y - from.y) * sy, w: b.w * sx, h: b.h * sy };
}

export interface Snap {
  dx: number;
  dy: number;
  guides: Guide[];
}

/**
 * snaps a moving box to the slide's edges and centre, and to the edges and centres of the other
 * shapes, when within `tol` EMU. Returns the correction to add and the lines to draw.
 */
export function snapMove(moving: Box, others: Box[], slide: { width: number; height: number }, tol: number): Snap {
  const xs = (b: Box) => [b.x, b.x + b.w / 2, b.x + b.w];
  const ys = (b: Box) => [b.y, b.y + b.h / 2, b.y + b.h];
  const targetsX = [0, slide.width / 2, slide.width, ...others.flatMap(xs)];
  const targetsY = [0, slide.height / 2, slide.height, ...others.flatMap(ys)];
  const best = (cands: number[], targets: number[]) => {
    let d: number | null = null;
    for (const c of cands)
      for (const t of targets) {
        const diff = t - c;
        if (Math.abs(diff) <= tol && (d === null || Math.abs(diff) < Math.abs(d))) d = diff;
      }
    return d ?? 0;
  };
  const dx = best(xs(moving), targetsX);
  const dy = best(ys(moving), targetsY);
  const m = { x: moving.x + dx, y: moving.y + dy, w: moving.w, h: moving.h };
  const guides: Guide[] = [];
  const seen = new Set<string>();
  const add = (axis: "x" | "y", at: number) => {
    const key = `${axis}${Math.round(at)}`;
    if (seen.has(key)) return;
    seen.add(key);
    guides.push({ axis, at });
  };
  if (dx) for (const c of xs(m)) for (const t of targetsX) if (Math.abs(t - c) < 0.5) add("x", t);
  if (dy) for (const c of ys(m)) for (const t of targetsY) if (Math.abs(t - c) < 0.5) add("y", t);
  return { dx, dy, guides };
}

/** the EMU tolerance for a snap at this zoom */
export const snapTol = (view: View) => (SNAP_PX * EMU_PX) / view.zoom;

/** whole-EMU rounding for what gets written into the file */
export const roundBox = (b: Box): Box => ({ x: Math.round(b.x), y: Math.round(b.y), w: Math.max(1, Math.round(b.w)), h: Math.max(1, Math.round(b.h)) });
