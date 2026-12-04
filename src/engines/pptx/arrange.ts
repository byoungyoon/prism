// 정렬 · 배분 · 회전 · 뒤집기 (파워포인트의 '정렬' 메뉴). The math is pure: it takes the picked
// shapes' boxes and gives back new ones; applyArrange writes them to the deck as one undo step.
// A rotated shape is lined up by what is seen — the box around it after turning — while its own
// (unturned) box only moves, so the turn and size stay as they were.
import type { Box, Deck } from "./model";

export interface Item extends Box {
  id: number;
  /** degrees */
  rot: number;
  flipH: boolean;
  flipV: boolean;
}

export type AlignHow = "left" | "center" | "right" | "top" | "middle" | "bottom";
export type ArrangeCmd =
  | { do: "align"; how: AlignHow }
  | { do: "distribute"; axis: "h" | "v" }
  | { do: "rotate"; by: 90 | -90 }
  | { do: "flip"; axis: "h" | "v" };

/** a change for one shape: a new place, a new turn, new flips (only what changes is given) */
export interface Change {
  id: number;
  x?: number;
  y?: number;
  rot?: number;
  flipH?: boolean;
  flipV?: boolean;
}

const norm = (deg: number) => {
  const d = ((deg % 360) + 360) % 360;
  return Math.abs(d - 360) < 1e-9 ? 0 : d;
};

/** the box a shape fills on the slide once turned (axis-aligned, around the same centre) */
export function seenBox(s: Item): Box {
  const r = (norm(s.rot) * Math.PI) / 180;
  const c = Math.abs(Math.cos(r));
  const n = Math.abs(Math.sin(r));
  const w = s.w * c + s.h * n;
  const h = s.w * n + s.h * c;
  const cx = s.x + s.w / 2;
  const cy = s.y + s.h / 2;
  return { x: cx - w / 2, y: cy - h / 2, w, h };
}

function union(boxes: Box[]): Box {
  const x0 = Math.min(...boxes.map((b) => b.x));
  const y0 = Math.min(...boxes.map((b) => b.y));
  const x1 = Math.max(...boxes.map((b) => b.x + b.w));
  const y1 = Math.max(...boxes.map((b) => b.y + b.h));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** 맞춤: one shape lines up with the slide, several with the box around them (PowerPoint's default) */
export function align(items: Item[], how: AlignHow, slide: { w: number; h: number }): Change[] {
  if (!items.length) return [];
  const ref = items.length === 1 ? { x: 0, y: 0, w: slide.w, h: slide.h } : union(items.map(seenBox));
  return items.map((s) => {
    const b = seenBox(s);
    switch (how) {
      case "left":
        return { id: s.id, x: Math.round(s.x + ref.x - b.x) };
      case "center":
        return { id: s.id, x: Math.round(s.x + ref.x + ref.w / 2 - (b.x + b.w / 2)) };
      case "right":
        return { id: s.id, x: Math.round(s.x + ref.x + ref.w - (b.x + b.w)) };
      case "top":
        return { id: s.id, y: Math.round(s.y + ref.y - b.y) };
      case "middle":
        return { id: s.id, y: Math.round(s.y + ref.y + ref.h / 2 - (b.y + b.h / 2)) };
      case "bottom":
        return { id: s.id, y: Math.round(s.y + ref.y + ref.h - (b.y + b.h)) };
    }
  });
}

/** 같은 간격으로 배분 (3개 이상): the two outermost stay, the ones between get equal gaps */
export function distribute(items: Item[], axis: "h" | "v"): Change[] {
  if (items.length < 3) return [];
  const pos = axis === "h" ? (b: Box) => b.x : (b: Box) => b.y;
  const len = axis === "h" ? (b: Box) => b.w : (b: Box) => b.h;
  const list = items
    .map((s) => ({ s, b: seenBox(s) }))
    .sort((a, b) => pos(a.b) + len(a.b) / 2 - (pos(b.b) + len(b.b) / 2) || a.s.id - b.s.id);
  const first = list[0].b;
  const last = list[list.length - 1].b;
  const span = pos(last) + len(last) - pos(first);
  const gap = (span - list.reduce((n, it) => n + len(it.b), 0)) / (list.length - 1);
  const out: Change[] = [];
  let at = pos(first);
  for (const { s, b } of list) {
    const d = at - pos(b);
    out.push(axis === "h" ? { id: s.id, x: Math.round(s.x + d) } : { id: s.id, y: Math.round(s.y + d) });
    at += len(b) + gap;
  }
  return out;
}

/** 오른쪽 90° (by 90) · 왼쪽 90° (by -90): each turns about its own centre */
export function rotate(items: Item[], by: 90 | -90): Change[] {
  return items.map((s) => ({ id: s.id, rot: norm(s.rot + by) }));
}

/** 좌우 / 상하 뒤집기: mirrors what is seen, so a turned shape's angle mirrors too (θ → −θ) */
export function flip(items: Item[], axis: "h" | "v"): Change[] {
  return items.map((s) => ({
    id: s.id,
    ...(axis === "h" ? { flipH: !s.flipH } : { flipV: !s.flipV }),
    ...(norm(s.rot) ? { rot: norm(-s.rot) } : {}),
  }));
}

export function plan(items: Item[], cmd: ArrangeCmd, slide: { w: number; h: number }): Change[] {
  switch (cmd.do) {
    case "align":
      return align(items, cmd.how, slide);
    case "distribute":
      return distribute(items, cmd.axis);
    case "rotate":
      return rotate(items, cmd.by);
    case "flip":
      return flip(items, cmd.axis);
  }
}

/** runs an arrange command on the picked shapes of a slide, as one undo step; false: nothing to do */
export function applyArrange(deck: Deck, slide: number, ids: number[], cmd: ArrangeCmd): boolean {
  const shapes = deck.slides()[slide]?.shapes.filter((s) => ids.includes(s.id)) ?? [];
  const changes = plan(shapes, cmd, { w: deck.width, h: deck.height });
  const byId = new Map(shapes.map((s) => [s.id, s]));
  const real = changes.filter((c) => {
    const s = byId.get(c.id)!;
    return (c.x != null && c.x !== s.x) || (c.y != null && c.y !== s.y) || (c.rot != null && c.rot !== s.rot) || (c.flipH != null && c.flipH !== s.flipH) || (c.flipV != null && c.flipV !== s.flipV);
  });
  if (!real.length) return false;
  deck.batch(() => {
    for (const c of real) {
      const s = byId.get(c.id)!;
      if (c.x != null || c.y != null) deck.setBox(slide, s.id, { x: c.x ?? s.x, y: c.y ?? s.y, w: s.w, h: s.h });
      if (c.rot != null && c.rot !== s.rot) deck.setRotation(slide, s.id, c.rot);
      if (c.flipH != null || c.flipV != null) deck.setFlip(slide, s.id, { flipH: c.flipH, flipV: c.flipV });
    }
  });
  return true;
}
