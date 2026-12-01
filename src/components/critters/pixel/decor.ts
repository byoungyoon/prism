// The enhancement drawings (lib/enhance.ts): each level adds a piece to the cat, and the pieces are
// worked out from the cat's own frame, dot by dot — where the head is, where the neck and the body
// are, the outline — so they follow every motion. A piece is a shape (solid: which dots it covers,
// the colour of each, a dark outline round it), not a picture typed in rows. "behind" dots are
// painted under the fur (wings, cape, aura); "front" dots over it. The face and the feeling signs
// come last, so no piece hides them.
import type { Frame } from "./art";
import { K } from "./art";
import type { Coat } from "./coats";
import { decorAt } from "../../../lib/enhance.ts";

export type Dot = [number, number, string];
export interface Decor {
  behind: Dot[];
  front: Dot[];
}

const OUT = "#2b2230";
const GOLD = "#f5c542";
const GOLD_D = "#b8862b";
const GOLD_L = "#ffec9e";
const WHITE = "#ffffff";
const RED = "#e4475b";
const STEEL = "#b9c3d1";
const STEEL_L = "#eef3fa";
const CAPE = "#b3283d";
const CAPE_D = "#6e1424";
const FEATHER = "#f4f8ff";
const FEATHER_D = "#b9cde8";
const BONE = "#f3ead2";
const DRAGON = "#5b2d7a";
const DRAGON_L = "#b57ee0";
const DRAGON_E = "#2a1240";
const SCALE = "#2f8f7a";
const FIRE_R = "#e8402a";
const FIRE = "#ff8a2a";
const FIRE_L = "#ffe066";
const GLOW = "rgba(255, 236, 170, 0.9)";
const AURA_GOLD = "rgba(255, 220, 120, 0.85)";
const GALAXY = "#7c5cff";
const GALAXY_L = "#cbbaff";
const STAR = "#fff7c2";

/** what a piece is worked out from: the frame's size, its head, neck, body and outline (all fine dots) */
interface Anchor {
  coat: Coat;
  /** the frame's size in fine dots */
  W: number;
  H: number;
  /** middle of the face */
  cx: number;
  /** top of the head */
  hTop: number;
  /** the row of the eyes */
  eyeY: number;
  /** where the neck is (the top of the chest) */
  neck: number;
  /** middle of the body (seen from the side: the body's own middle) */
  mid: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  /** seen from the side (walking, lying): the neck is behind the head */
  side: boolean;
  asleep: boolean;
  filled: (x: number, y: number) => boolean;
}

type Put = (x: number, y: number, c: string) => void;
type Paint = (a: Anchor) => Dot[];
type Shape = (x: number, y: number) => boolean;

/** dots drawn with `put`: kept only where they are inside the frame */
function dots(a: Anchor, draw: (put: Put) => void): Dot[] {
  const out: Dot[] = [];
  draw((x, y, c) => {
    const xi = Math.round(x);
    const yi = Math.round(y);
    if (xi >= 0 && xi < a.W && yi >= 0 && yi < a.H) out.push([xi, yi, c]);
  });
  return out;
}

/**
 * A solid piece: the dots `inside` covers, each coloured by `pick`, with a one-dot outline round it
 * (`edge`, or none). The outline goes first, so the piece's own dots are on top of it.
 */
function solid(a: Anchor, inside: Shape, pick: (x: number, y: number) => string, edge: string | null = OUT): Dot[] {
  const body = new Map<string, string>();
  for (let y = 0; y < a.H; y++)
    for (let x = 0; x < a.W; x++) if (inside(x, y)) body.set(`${x},${y}`, pick(x, y));
  const out: Dot[] = [];
  if (edge) {
    const rim = new Set<string>();
    for (const k of body.keys()) {
      const [x, y] = k.split(",").map(Number);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx;
        const ny = y + dy;
        const nk = `${nx},${ny}`;
        if (nx >= 0 && ny >= 0 && nx < a.W && ny < a.H && !body.has(nk) && !rim.has(nk)) {
          rim.add(nk);
          out.push([nx, ny, edge]);
        }
      }
    }
  }
  for (const [k, c] of body) {
    const [x, y] = k.split(",").map(Number);
    out.push([x, y, c]);
  }
  return out;
}

const ell =
  (cx: number, cy: number, rx: number, ry: number): Shape =>
  (x, y) =>
    ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;
/** a tube along points [x, y, radius] (the radius grows or shrinks between points) */
const tube =
  (pts: [number, number, number][]): Shape =>
  (x, y) => {
    for (let n = 1; n < pts.length; n++) {
      const [ax, ay, ar] = pts[n - 1];
      const [bx, by, br] = pts[n];
      const dx = bx - ax;
      const dy = by - ay;
      const len2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len2));
      const px = ax + dx * t;
      const py = ay + dy * t;
      const r = ar + (br - ar) * t;
      if ((x - px) ** 2 + (y - py) ** 2 <= r * r) return true;
    }
    return false;
  };
const any =
  (...fs: Shape[]): Shape =>
  (x, y) =>
    fs.some((f) => f(x, y));

/** a sparkle: a bright dot with white arms (big: gold arms too) */
function spark(put: Put, x: number, y: number, big = false) {
  put(x, y, GOLD_L);
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) put(x + dx, y + dy, WHITE);
  if (big) for (const [dx, dy] of [[2, 0], [-2, 0], [0, 2], [0, -2]]) put(x + dx, y + dy, GOLD);
}


/**
 * A hand-drawn piece: `rows` is the picture, one character per drawing dot (each a K × K block of fine dots),
 * `pal` maps the characters to colours ('.' is nothing). The character at (ax, ay) sits on the point (x, y)
 * (fine dots); `dir` -1 draws it mirrored (the other side of the cat).
 */
function art(rows: string[], pal: Record<string, string>, at: { x: number; y: number; ax: number; ay: number; dir?: 1 | -1 }): Dot[] {
  const out: Dot[] = [];
  const dir = at.dir ?? 1;
  const cx = Math.round(at.x / K);
  const cy = Math.round(at.y / K);
  rows.forEach((row, r) => {
    for (let c = 0; c < row.length; c++) {
      const col = pal[row[c]];
      if (!col) continue;
      const bx = (cx + dir * (c - at.ax)) * K;
      const by = (cy + (r - at.ay)) * K;
      for (let dy = 0; dy < K; dy++) for (let dx = 0; dx < K; dx++) out.push([bx + dx, by + dy, col]);
    }
  });
  return out.filter(([x, y]) => x >= 0 && y >= 0);
}

const PAINT: Record<string, { layer: "behind" | "front"; paint: Paint }> = {
  // a gold collar round the neck (below the mouth), only on the fur
  collar: {
    layer: "front",
    paint: (a) =>
      dots(a, (put) => {
        if (a.side) {
          for (let x = a.cx - 8; x <= a.cx - 3; x++) for (const y of [a.neck + 2, a.neck + 3]) if (a.filled(x, y)) put(x, y, y === a.neck + 2 ? GOLD : GOLD_D);
          return;
        }
        for (let x = a.cx - 9; x <= a.cx + 9; x++) for (const y of [a.neck + 2, a.neck + 3]) if (a.filled(x, y)) put(x, y, y === a.neck + 2 ? GOLD : GOLD_D);
      }),
  },
  // a red jewel on the chest
  gem: {
    layer: "front",
    paint: (a) =>
      dots(a, (put) => {
        const x = Math.round(a.side ? a.cx - 5 : a.cx);
        put(x, a.neck + 6, RED);
        put(x + 1, a.neck + 6, RED);
        put(x, a.neck + 7, "#ffd6dc");
      }),
  },
  // a pale line of light just outside the outline
  glow: {
    layer: "behind",
    paint: (a) =>
      dots(a, (put) => {
        for (let y = a.minY - 2; y <= a.maxY + 2; y++)
          for (let x = a.minX - 2; x <= a.maxX + 2; x++) {
            if (a.filled(x, y)) continue;
            if (a.filled(x - 1, y) || a.filled(x + 1, y) || a.filled(x, y - 1) || a.filled(x, y + 1)) put(x, y, GLOW);
          }
      }),
  },
  // two sparkles beside the cat
  spark: {
    layer: "front",
    paint: (a) =>
      dots(a, (put) => {
        spark(put, a.minX - 4, a.minY + 4, true);
        spark(put, a.maxX + 4, a.minY + 10);
      }),
  },
  // a crescent moon over the head
  moon: {
    layer: "front",
    paint: (a) => solid(a, (x, y) => ell(a.cx - 22, a.hTop - 8, 5, 5)(x, y) && !ell(a.cx - 20, a.hTop - 9, 4.5, 4.5)(x, y), () => GOLD_L),
  },
  // a gold crown with five points, sitting on the head (drawn by hand: spikes up, a band with a red gem)
  crown: {
    layer: "front",
    paint: (a) =>
      art(
        [
          "l..l.l.l..l",
          "ll.lllll.ll",
          "oggggRggggo",
          "odddddddddo",
        ],
        { l: GOLD_L, g: GOLD, d: GOLD_D, R: RED, o: OUT },
        { x: a.cx, y: a.hTop, ax: 5, ay: 3 },
      ),
  },
  // gold hoops in the ears
  earring: {
    layer: "front",
    paint: (a) =>
      dots(a, (put) => {
        for (const x of [a.cx - 13, a.cx + 13]) {
          put(x, a.hTop + 9, GOLD);
          put(x, a.hTop + 10, GOLD_D);
        }
      }),
  },
  // a steel helmet over the crown of the head, its brim above the eyes, with a red crest (drawn by hand)
  helmet: {
    layer: "front",
    paint: (a) => {
      if (a.asleep) return [];
      return art(
        [
          "........R........",
          "........R........",
          ".......ooo.......",
          "....oolLLSSoo....",
          "...oLLLLSSSSSo...",
          "..oLSSSSSSSSSSo..",
          "..oGGGGGGGGGGGo..",
        ],
        { o: OUT, l: STEEL_L, L: STEEL_L, S: STEEL, G: GOLD_D, R: RED },
        { x: a.cx, y: a.hTop, ax: 8, ay: 2 },
      );
    },
  },
  // a steel breastplate on the chest, with a gold ridge and a gold lower edge
  breastplate: {
    layer: "front",
    paint: (a) => {
      const half = a.side ? 7 : 11;
      const x0 = a.side ? a.cx - 6 : a.cx;
      return solid(
        a,
        (x, y) => a.filled(x, y) && Math.abs(x - x0) <= half && y >= a.neck + 2 && y <= a.neck + 15,
        (x, y) => (y >= a.neck + 14 ? GOLD_D : Math.abs(x - x0) <= 0 ? GOLD : STEEL),
      );
    },
  },
  // round steel shoulder plates
  pauldrons: {
    layer: "front",
    paint: (a) => {
      const shapes: Shape = a.side ? ell(a.cx - 6, a.neck + 5, 6, 4.5) : any(ell(a.cx - 13, a.neck + 4, 5, 4.5), ell(a.cx + 13, a.neck + 4, 5, 4.5));
      return solid(a, shapes, (_x, y) => (y < a.neck + 3 ? STEEL_L : STEEL));
    },
  },
  // a red cape hanging behind the warrior, its hem darker
  cape: {
    layer: "behind",
    paint: (a) => {
      const inside: Shape = (x, y) =>
        y >= a.neck + 5 &&
        y <= a.maxY + 1 &&
        (a.side ? x >= a.minX - 1 && x <= a.cx - 4 : Math.abs(x - a.cx) <= 15 - (y - a.neck) * 0.06);
      return solid(a, inside, (_, y) => (y >= a.maxY - 2 ? CAPE_D : CAPE));
    },
  },
  // a pair of feathered wings, from the shoulders up and out (drawn by hand, one per side)
  wings: {
    layer: "behind",
    paint: (a) => {
      const rows = [
        ".........oo....",
        "......oofffo...",
        "...oofffffffo..",
        ".oofffdfffffffo",
        "offfdfffffdfffo",
        "ofdfffffdfffffo",
        "offfdffffdffffo",
        ".ofdfffdfffffo.",
        "..offfdffffo...",
        "...oofffffo....",
        "....ooooo......",
      ];
      const pal = { o: OUT, f: FEATHER, d: FEATHER_D };
      const root = { x: a.cx, y: a.neck + 6, ax: 2, ay: 10 };
      return a.side ? art(rows, pal, { ...root, x: a.cx - 4 }) : [...art(rows, pal, root), ...art(rows, pal, { ...root, dir: -1 })];
    },
  },
  // a mane of fur round the head (the cat's own fur, so the colour follows the coat)
  mane: {
    layer: "behind",
    paint: (a) => {
      const cy = a.hTop + 8;
      const inside: Shape = (x, y) => {
        const dx = (x - a.cx) / 22;
        const dy = (y - cy) / 18;
        const rho = Math.sqrt(dx * dx + dy * dy);
        return rho >= 0.6 && rho <= 1 + 0.16 * Math.abs(Math.sin(Math.atan2(dy, dx) * 5));
      };
      return solid(a, inside, (x, y) => ((x + y) % 3 === 0 ? a.coat.side : a.coat.top));
    },
  },
  // two more tails, swaying up behind (in the cat's tail colour)
  tails: {
    layer: "behind",
    paint: (a) => {
      const pts: [number, number, number][][] = a.side
        ? [
            [[a.minX + 2, a.maxY - 10, 2.4], [a.minX - 6, a.maxY - 22, 2], [a.minX - 4, a.maxY - 34, 1.4]],
            [[a.minX + 4, a.maxY - 6, 2], [a.minX - 4, a.maxY - 14, 1.8], [a.minX - 12, a.maxY - 20, 1.2]],
          ]
        : [
            [[a.minX + 2, a.maxY - 8, 2.4], [a.minX - 4, a.maxY - 16, 2], [a.minX - 8, a.maxY - 30, 1.4]],
            [[a.maxX - 2, a.maxY - 8, 2.4], [a.maxX + 4, a.maxY - 16, 2], [a.maxX + 8, a.maxY - 30, 1.4]],
          ];
      return solid(a, any(...pts.map(tube)), () => a.coat.tail);
    },
  },
  // two curved bone horns on the head
  horns: {
    layer: "front",
    paint: (a) => {
      const shapes: Shape = a.side
        ? tube([[a.cx - 2, a.hTop + 2, 2.4], [a.cx - 4, a.hTop - 4, 1.8], [a.cx - 8, a.hTop - 10, 0.8]])
        : any(
            tube([[a.cx - 8, a.hTop + 2, 2.4], [a.cx - 12, a.hTop - 3, 1.8], [a.cx - 15, a.hTop - 9, 0.8]]),
            tube([[a.cx + 8, a.hTop + 2, 2.4], [a.cx + 12, a.hTop - 3, 1.8], [a.cx + 15, a.hTop - 9, 0.8]]),
          );
      return solid(a, shapes, () => BONE);
    },
  },
  // dragon wings: a leathery membrane with scalloped edges and bony ribs, drawn by hand (one per side)
  dragonwings: {
    layer: "behind",
    paint: (a) => {
      const rows = [
        "...........o......",
        "..........orr.....",
        "........oorrro....",
        "......oorrrrrro...",
        "....oorrrrrrrrro..",
        "..oorrrrrrrrrrrro.",
        ".oorrrrrrrrrrrrrro",
        "oorrrrrrrrrrrrrrro",
        ".oorrrrrrrrrrrrro.",
        "..ooorrrrrrrrrro..",
        "....oooorrroooo...",
      ];
      const pal = { o: DRAGON_E, r: DRAGON, l: DRAGON_L };
      const root = { x: a.cx, y: a.neck + 6, ax: 1, ay: 10 };
      return a.side ? art(rows, pal, { ...root, x: a.cx - 4 }) : [...art(rows, pal, root), ...art(rows, pal, { ...root, dir: -1 })];
    },
  },
  // dragon scales: a lattice of dark green dots on the body
  scales: {
    layer: "front",
    paint: (a) =>
      dots(a, (put) => {
        for (let y = a.neck + 2; y <= a.maxY; y++)
          for (let x = a.minX; x <= a.maxX; x++) if (a.filled(x, y) && y % 3 === 0 && (x + ((y >> 1) & 1) * 2) % 4 === 0) put(x, y, SCALE);
      }),
  },
  // flames curling up at the paws and the back
  fire: {
    layer: "behind",
    paint: (a) => {
      const flame = (bx: number, by: number, w: number, h: number): Dot[] =>
        solid(
          a,
          (x, y) => {
            const dy = by - y;
            if (dy < 0 || dy > h) return false;
            return Math.abs(x - bx) <= w * (1 - dy / h) * 0.95 + 0.5;
          },
          (x, y) => {
            const dy = by - y;
            if (Math.abs(x - bx) <= w * 0.4 * (1 - dy / h) && dy < h * 0.7) return FIRE_L;
            return dy < h * 0.6 ? FIRE : FIRE_R;
          },
          null,
        );
      return [
        ...flame(a.minX - 3, a.maxY + 1, 4, 12),
        ...flame(a.maxX + 3, a.maxY + 1, 4, 12),
        ...flame(a.minX - 5, a.minY + 10, 3, 9),
        ...flame(a.maxX + 5, a.minY + 8, 3, 9),
      ];
    },
  },
  // a halo of gold over the head
  halo: {
    layer: "front",
    paint: (a) => {
      const ring: Shape = (x, y) => ell(a.cx, a.hTop - 8, 16, 4)(x, y) && !ell(a.cx, a.hTop - 8, 13.5, 2.5)(x, y);
      return [
        ...solid(a, ring, () => GOLD_L, GOLD_D),
        ...dots(a, (put) => {
          spark(put, a.cx - 17, a.hTop - 8);
          spark(put, a.cx + 17, a.hTop - 8);
        }),
      ];
    },
  },
  // a galaxy: a golden aura and a band of stars round the whole cat
  cosmos: {
    layer: "behind",
    paint: (a) => {
      const cx = (a.minX + a.maxX) / 2;
      const rx = (a.maxX - a.minX) / 2 + 14;
      const ry = (a.maxY - a.minY) / 2 + 12;
      const aura: Shape = (x, y) => ell(cx, a.mid, rx, ry)(x, y) && !ell(cx, a.mid, rx - 3, ry - 3)(x, y);
      const band: Shape = (x, y) => ell(cx, a.mid, rx + 6, ry + 5)(x, y) && !ell(cx, a.mid, rx + 3, ry + 2)(x, y);
      return [
        ...solid(a, aura, () => AURA_GOLD, null),
        ...solid(a, band, (x, y) => ((x * 7 + y * 13) % 11 === 0 ? STAR : (x + y) % 2 ? GALAXY : GALAXY_L), null),
      ];
    },
  },
  // four stars circling the cat on an orbit
  orbit: {
    layer: "front",
    paint: (a) =>
      dots(a, (put) => {
        const rx = (a.maxX - a.minX) / 2 + 10;
        const ry = (a.maxY - a.minY) / 2 + 8;
        const cx = (a.minX + a.maxX) / 2;
        for (const deg of [30, 150, 250, 320]) {
          const r = (deg * Math.PI) / 180;
          spark(put, cx + rx * Math.cos(r), a.mid + ry * Math.sin(r), true);
        }
      }),
  },
};

/** a piece that replaces others: when it is worn, the ones it covers are not drawn */
const COVERS: Record<string, string[]> = {
  helmet: ["crown"],
  horns: ["crown", "helmet"],
  halo: ["crown"],
  dragonwings: ["wings"],
};

/**
 * Grows a frame onto a bigger canvas (W × H fine dots), with the cat in the middle sideways and on the
 * same floor (extra room goes above it). Every position in the frame moves with the drawing.
 */
export function expandFrame(f: Frame, W: number, H: number): Frame {
  const oldH = f.fine.length;
  const oldW = f.fine[0].length;
  const padX = (W - oldW) / 2;
  const padY = H - oldH;
  const fine = Array.from({ length: H }, () => Array<string>(W).fill("."));
  for (let y = 0; y < oldH; y++) for (let x = 0; x < oldW; x++) fine[y + padY][x + padX] = f.fine[y][x];
  const dx = padX / K;
  const dy = padY / K;
  return {
    ...f,
    fine,
    top: f.top + dy,
    faceX: f.faceX === undefined ? undefined : f.faceX + padX,
    bodyY: f.bodyY === undefined ? undefined : f.bodyY + padY,
    front: f.front && { ...f.front, eyes: [f.front.eyes[0] + dx, f.front.eyes[1] + dx], eyeY: f.front.eyeY + dy, nose: [f.front.nose[0] + dx, f.front.nose[1] + dy] },
  };
}

/** the decorations a cat at this enhancement level wears, on this frame (already expanded to the level's size) */
export function decorDots(f: Frame, grid: string[][], level: number, coat: Coat): Decor {
  const out: Decor = { behind: [], front: [] };
  const hidden = new Set(decorAt(level).flatMap((id) => COVERS[id] ?? []));
  const ids = decorAt(level).filter((id) => !hidden.has(id));
  if (!ids.length) return out;
  const H = grid.length;
  const W = grid[0].length;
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
  const side = f.bodyY !== undefined;
  const a: Anchor = {
    coat,
    W,
    H,
    cx: f.faceX ?? W / 2,
    hTop,
    eyeY: f.front ? f.front.eyeY * K : hTop + 14,
    neck: hTop + (side ? 14 : 21),
    mid: f.bodyY ?? (hTop + 21 + maxY) / 2,
    minX,
    maxX,
    minY,
    maxY,
    side,
    asleep: !!f.asleep,
    filled,
  };
  for (const id of ids) {
    const p = PAINT[id];
    if (!p) continue;
    (p.layer === "behind" ? out.behind : out.front).push(...p.paint(a));
  }
  return out;
}
