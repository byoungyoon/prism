// The enhancement decorations (lib/enhance.ts) drawn on a pixel cat: collar, gems, wings, crowns…
// They are placed from the cat's own drawing, frame by frame (where the head is, where the body
// and the silhouette are), so they follow every motion. "behind" dots are painted under the cat
// (glow, aura, wings); "front" dots over it. The face and the feeling signs are painted last, so a
// decoration never hides them. Dots outside the frame are dropped, so nothing is cut off oddly.
import { K, type Frame } from "./art";
import { FLOOR, H, W } from "./walk";
import { decorAt } from "../../../lib/enhance.ts";

export type Dot = [number, number, string];
export interface Decor {
  behind: Dot[];
  front: Dot[];
}

const GOLD = "#f5c542";
const GOLD_DARK = "#b8862b";
const GOLD_LIGHT = "#ffec9e";
const WHITE = "#ffffff";
const RED = "#e4475b";
const RED_LIGHT = "#ffd6dc";
const BLUE = "#6fb7ff";
const SILVER = "#d9dde3";
const SILVER_DARK = "#8f97a3";
const GLOW = "rgba(255, 236, 170, 0.9)";
const AURA = "rgba(170, 215, 255, 0.85)";
const AURA_GOLD = "rgba(255, 220, 120, 0.85)";
const WING = "#eaf4ff";
const WING_EDGE = "#6f9fd6";

/** where things are in fine dots: the head, the neck, the body's middle, the outline */
interface Anchor {
  cx: number;
  hTop: number;
  neck: number;
  mid: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  /** seen from the side: the neck is behind the head, not under it */
  side: boolean;
  filled: (x: number, y: number) => boolean;
}

type Paint = (a: Anchor) => Dot[];

/** a dot if it is inside the frame */
const put = (out: Dot[], x: number, y: number, c: string) => {
  const xi = Math.round(x);
  const yi = Math.round(y);
  if (xi >= 0 && xi < W && yi >= 0 && yi < H) out.push([xi, yi, c]);
};
/** a plus-shaped sparkle centred on (x, y) */
const spark = (out: Dot[], x: number, y: number, big = false) => {
  put(out, x, y, GOLD_LIGHT);
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) put(out, x + dx, y + dy, WHITE);
  if (big) for (const [dx, dy] of [[2, 0], [-2, 0], [0, 2], [0, -2]]) put(out, x + dx, y + dy, GOLD);
};
/** a crown of three (or five) points on the head, the base at row `y` */
const crown = (out: Dot[], cx: number, y: number, half: number, points: number) => {
  for (let x = cx - half; x <= cx + half; x++) put(out, x, y, GOLD);
  for (let x = cx - half; x <= cx + half; x++) put(out, x, y + 1, GOLD_DARK);
  const step = points === 5 ? Math.max(1, Math.round(half / 2)) : half;
  for (const x of points === 5 ? [cx - step * 2, cx - step, cx, cx + step, cx + step * 2] : [cx - step, cx, cx + step]) {
    put(out, x, y - 1, GOLD);
    put(out, x, y - 2, GOLD);
    put(out, x, y - 3, GOLD_LIGHT);
  }
  put(out, cx, y + 0, RED);
};
/** an ellipse outline (dots only) centred on (cx, cy) */
const ring = (out: Dot[], cx: number, cy: number, rx: number, ry: number, c: string, keep?: (x: number, y: number) => boolean) => {
  for (let a = 0; a < 360; a += 6) {
    const r = (a * Math.PI) / 180;
    const x = Math.round(cx + Math.cos(r) * rx);
    const y = Math.round(cy + Math.sin(r) * ry);
    if (!keep || keep(x, y)) put(out, x, y, c);
  }
};
/** a wing from the body's side outward: `dir` -1 left, 1 right */
const wing = (out: Dot[], a: Anchor, dir: -1 | 1, big: boolean) => {
  const base = dir < 0 ? a.minX + 1 : a.maxX - 1;
  const top = a.mid - 10;
  const len = big ? 10 : 7;
  const rows = big ? 16 : 12;
  for (let dy = 0; dy < rows; dy++) {
    const w = Math.round(len * Math.sin(Math.min(Math.PI, ((dy + 0.5) / rows) * Math.PI)));
    for (let dx = 0; dx <= w; dx++) {
      const edge = dx === w || dy === 0;
      put(out, base + dir * dx, top + dy, edge ? WING_EDGE : WING);
    }
  }
};

const PAINT: Record<string, { layer: "behind" | "front"; paint: Paint }> = {
  // a collar of gold on the neck, only where there is fur
  collar: {
    layer: "front",
    paint: (a) => {
      const out: Dot[] = [];
      if (a.side) {
        // a band across the back of the neck, where the fur meets the back
        for (let x = a.cx - 8; x <= a.cx - 3; x++)
          for (const y of [a.neck, a.neck + 1, a.neck + 2]) if (a.filled(x, y)) put(out, x, y, y === a.neck ? GOLD : GOLD_DARK);
        return out;
      }
      for (let x = a.cx - 9; x <= a.cx + 9; x++)
        for (const y of [a.neck, a.neck + 1]) if (a.filled(x, y)) put(out, x, y, y === a.neck ? GOLD : GOLD_DARK);
      return out;
    },
  },
  gem: {
    layer: "front",
    paint: (a) => {
      const out: Dot[] = [];
      const x = Math.round(a.side ? a.cx - 5 : a.cx);
      put(out, x, a.neck + 2, RED);
      put(out, x + 1, a.neck + 2, RED);
      put(out, x, a.neck + 3, RED_LIGHT);
      return out;
    },
  },
  // a pale line of light just outside the outline
  glow: {
    layer: "behind",
    paint: (a) => {
      const out: Dot[] = [];
      for (let y = a.minY - 2; y <= a.maxY + 2; y++)
        for (let x = a.minX - 2; x <= a.maxX + 2; x++) {
          if (a.filled(x, y)) continue;
          if (a.filled(x - 1, y) || a.filled(x + 1, y) || a.filled(x, y - 1) || a.filled(x, y + 1)) put(out, x, y, GLOW);
        }
      return out;
    },
  },
  spark: {
    layer: "front",
    paint: (a) => {
      const out: Dot[] = [];
      spark(out, a.minX - 3, a.minY + 4, true);
      spark(out, a.maxX + 3, a.minY + 10);
      return out;
    },
  },
  moon: {
    layer: "front",
    paint: (a) => {
      const out: Dot[] = [];
      const rows = [".##", "##.", "##.", ".##"];
      rows.forEach((r, dy) => [...r].forEach((c, dx) => c === "#" && put(out, a.cx - 19 + dx, a.hTop - 4 + dy, GOLD_LIGHT)));
      return out;
    },
  },
  crown: {
    layer: "front",
    paint: (a) => {
      const out: Dot[] = [];
      crown(out, Math.round(a.cx), a.hTop, 6, 3);
      return out;
    },
  },
  earring: {
    layer: "front",
    paint: (a) => {
      const out: Dot[] = [];
      for (const x of [a.cx - 12, a.cx + 12]) {
        put(out, x, a.hTop + 9, GOLD);
        put(out, x, a.hTop + 10, GOLD_DARK);
      }
      return out;
    },
  },
  "spark+": {
    layer: "front",
    paint: (a) => {
      const out: Dot[] = [];
      spark(out, a.minX - 1, a.mid - 6);
      spark(out, a.maxX + 1, a.mid + 4, true);
      spark(out, a.cx, a.minY - 3);
      return out;
    },
  },
  brow: {
    layer: "front",
    paint: (a) => {
      const out: Dot[] = [];
      put(out, a.cx - 1, a.hTop + 4, BLUE);
      put(out, a.cx, a.hTop + 4, BLUE);
      return out;
    },
  },
  aura: {
    layer: "behind",
    paint: (a) => {
      const out: Dot[] = [];
      ring(out, a.cx, a.mid, (a.maxX - a.minX) / 2 + 4, (a.maxY - a.minY) / 2 + 3, AURA, (x, y) => !a.filled(x, y));
      return out;
    },
  },
  bell: {
    layer: "front",
    paint: (a) => {
      const out: Dot[] = [];
      const x = Math.round(a.side ? a.cx - 9 : a.cx + 9);
      put(out, x, a.neck + 2, SILVER);
      put(out, x + 1, a.neck + 2, SILVER);
      put(out, x, a.neck + 3, SILVER_DARK);
      put(out, x + 1, a.neck + 3, SILVER_DARK);
      return out;
    },
  },
  halo: {
    layer: "front",
    paint: (a) => {
      const out: Dot[] = [];
      ring(out, a.cx, a.hTop - 3, 9, 2, GOLD);
      return out;
    },
  },
  wings: {
    layer: "behind",
    paint: (a) => {
      const out: Dot[] = [];
      wing(out, a, -1, false);
      wing(out, a, 1, false);
      return out;
    },
  },
  stars: {
    layer: "front",
    paint: (a) => {
      const out: Dot[] = [];
      for (const [x, y] of [[a.cx - 14, a.hTop - 1], [a.cx + 14, a.hTop - 1], [a.cx - 13, a.mid + 6], [a.cx + 13, a.mid + 6]]) spark(out, x, y);
      return out;
    },
  },
  "crown+": {
    layer: "front",
    paint: (a) => {
      const out: Dot[] = [];
      crown(out, Math.round(a.cx), a.hTop, 8, 5);
      return out;
    },
  },
  "aura+": {
    layer: "behind",
    paint: (a) => {
      const out: Dot[] = [];
      ring(out, a.cx, a.mid, (a.maxX - a.minX) / 2 + 7, (a.maxY - a.minY) / 2 + 6, AURA_GOLD, (x, y) => !a.filled(x, y));
      return out;
    },
  },
  orb: {
    layer: "behind",
    paint: (a) => {
      const out: Dot[] = [];
      for (let x = a.cx - 16; x <= a.cx + 16; x++) for (const y of [FLOOR + 2, FLOOR + 3]) if ((x - a.cx) ** 2 / 256 + (y - FLOOR - 2.5) ** 2 / 6 <= 1) put(out, x, y, GLOW);
      return out;
    },
  },
  "wings+": {
    layer: "behind",
    paint: (a) => {
      const out: Dot[] = [];
      wing(out, a, -1, true);
      wing(out, a, 1, true);
      for (const x of [a.minX - 1, a.maxX + 1]) put(out, x, a.mid - 8, GOLD);
      return out;
    },
  },
  "halo+": {
    layer: "front",
    paint: (a) => {
      const out: Dot[] = [];
      ring(out, a.cx, a.hTop - 4, 10, 3, GOLD);
      ring(out, a.cx, a.hTop - 4, 8, 2, GOLD_LIGHT);
      return out;
    },
  },
  final: {
    layer: "front",
    paint: (a) => {
      const out: Dot[] = [];
      spark(out, a.minX - 3, a.minY + 4, true);
      spark(out, a.maxX + 3, a.minY + 4, true);
      spark(out, a.cx - 16, a.mid + 10, true);
      spark(out, a.cx + 16, a.mid + 10, true);
      ring(out, a.cx, a.mid, (a.maxX - a.minX) / 2 + 9, (a.maxY - a.minY) / 2 + 8, AURA_GOLD, (x, y) => !a.filled(x, y));
      return out;
    },
  },
};

/** the decorations a cat at this enhancement level wears, on this frame of its drawing */
export function decorDots(f: Frame, grid: string[][], level: number): Decor {
  const out: Decor = { behind: [], front: [] };
  const ids = decorAt(level);
  if (!ids.length) return out;
  const filled = (x: number, y: number) => y >= 0 && y < H && x >= 0 && x < W && grid[y][x] !== ".";
  let minX = W;
  let maxX = 0;
  let minY = H;
  let maxY = 0;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++)
      if (grid[y][x] !== ".") {
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
        minY = Math.min(minY, y);
        maxY = Math.max(maxY, y);
      }
  const hTop = f.top * K;
  const a: Anchor = {
    cx: f.faceX ?? W / 2,
    hTop,
    // seen from the side the head sits forward, so its underside (the neck) is higher
    neck: hTop + (f.bodyY !== undefined ? 14 : 21),
    side: f.bodyY !== undefined,
    mid: f.bodyY ?? (hTop + 21 + FLOOR) / 2,
    minX,
    maxX,
    minY,
    maxY,
    filled,
  };
  for (const id of ids) {
    const p = PAINT[id];
    if (!p) continue;
    (p.layer === "behind" ? out.behind : out.front).push(...p.paint(a));
  }
  return out;
}
