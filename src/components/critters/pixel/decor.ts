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
function art(rows: string[], pal: Record<string, string>, at: { x: number; y: number; ax: number; ay: number; dir?: 1 | -1; ox?: number }): Dot[] {
  const out: Dot[] = [];
  const dir = at.dir ?? 1;
  const cx = Math.round(at.x / K) + dir * (at.ox ?? 0);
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

/** is (x, y) inside the triangle p, q, r */
function inTri(x: number, y: number, p: [number, number], q: [number, number], r: [number, number]): boolean {
  const side = (a: [number, number], b: [number, number]) => (x - b[0]) * (a[1] - b[1]) - (a[0] - b[0]) * (y - b[1]);
  const d1 = side(p, q);
  const d2 = side(q, r);
  const d3 = side(r, p);
  return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
}

/** a colour `k` of the way from `a` to `b` (both #rrggbb) */
function mixHex(a: string, b: string, k: number): string {
  const pa = parseInt(a.slice(1), 16);
  const pb = parseInt(b.slice(1), 16);
  const ch = (s: number) => Math.round(((pa >> s) & 255) * (1 - k) + ((pb >> s) & 255) * k);
  return "#" + [16, 8, 0].map((s) => ch(s).toString(16).padStart(2, "0")).join("");
}

/** brightness of a #rrggbb colour, 0 (black) to 1 (white) */
function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  return (((n >> 16) & 255) * 0.3 + ((n >> 8) & 255) * 0.59 + (n & 255) * 0.11) / 255;
}

const PAINT: Record<string, { layer: "behind" | "front"; paint: Paint }> = {
  // a gold collar with a little bell under the chin (below the mouth), only on the fur
  collar: {
    layer: "front",
    paint: (a) =>
      dots(a, (put) => {
        const n = a.side ? 5 : 9;
        const x0 = Math.round(a.side ? a.cx - 8 : a.cx - n);
        for (let x = x0; x <= x0 + 2 * n; x++) for (const y of [a.neck + 2, a.neck + 3]) if (a.filled(x, y)) put(x, y, y === a.neck + 2 ? GOLD : GOLD_D);
        if (!a.side) {
          put(Math.round(a.cx), a.neck + 4, GOLD_L);
          put(Math.round(a.cx), a.neck + 5, GOLD);
        }
      }),
  },
  // a red jewel on the chest
  gem: {
    layer: "front",
    paint: (a) =>
      dots(a, (put) => {
        const x = Math.round(a.side ? a.cx - 5 : a.cx) - 1;
        for (let dy = 0; dy < 4; dy++) for (let dx = 0; dx < 4; dx++) put(x + dx, a.neck + 6 + dy, dx < 2 && dy < 2 ? "#ffd6dc" : RED);
      }),
  },
  // a pale line of light just outside the outline
  glow: {
    layer: "behind",
    paint: (a) =>
      dots(a, (put) => {
        // a band two fine dots wide round the outline, so it reads at double size
        for (let y = a.minY - 3; y <= a.maxY + 3; y++)
          for (let x = a.minX - 3; x <= a.maxX + 3; x++) {
            if (a.filled(x, y)) continue;
            let near = false;
            for (let dy = -2; dy <= 2 && !near; dy++) for (let dx = -2; dx <= 2 && !near; dx++) if (a.filled(x + dx, y + dy)) near = true;
            if (near) put(x, y, GLOW);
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
      art(["l..l.l.l..l", "ll.lllll.ll", "oggggRggggo", "odddddddddo"], { l: GOLD_L, g: GOLD, d: GOLD_D, R: RED, o: OUT }, { x: a.cx, y: a.hTop, ax: 5, ay: 3 }),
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
  // a steel breastplate that follows the body: a ridge down the middle, two tones, a gold belt, a red gem
  breastplate: {
    layer: "front",
    paint: (a) => {
      // the plate follows the torso: narrower toward the belly, and it stops above the paws
      // starts below the collar, so the mouth stays clear
      const top = a.neck + 4;
      const bottom = a.maxY - 7;
      const inside: Shape = a.side
        ? (x, y) => y >= top && y <= bottom && a.filled(x, y) && x >= a.minX + 3 && x <= a.cx + 4
        : (x, y) => y >= top && y <= bottom && a.filled(x, y) && Math.abs(x - a.cx) <= Math.max(7, 11 - (y - top) * 0.1);
      return solid(
        a,
        inside,
        (x, y) => {
          if (y >= bottom - 1) return GOLD_D;
          if (!a.side && y === top + 3 && Math.abs(x - a.cx) <= 1) return RED;
          if (a.side) return y < (top + bottom) / 2 ? STEEL_L : STEEL;
          const dx = x - a.cx;
          if (Math.abs(dx) < 1) return WHITE; // the ridge down the middle
          return dx < 0 ? STEEL_L : "#7d8798";
        },
        GOLD_D,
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
      // hangs behind the body and flares out at the hem, so it shows at both sides and below the feet
      const inside: Shape = (x, y) =>
        y >= a.neck + 5 &&
        y <= a.maxY + 3 &&
        (a.side ? x >= a.minX - 1 && x <= a.cx - 4 : Math.abs(x - a.cx) <= 12 + Math.max(0, y - (a.maxY - 8)) * 1.2);
      return solid(a, inside, (_, y) => (y >= a.maxY - 1 ? CAPE_D : CAPE));
    },
  },
  // a pair of feathered wings, from the shoulders up and out: stepped layers of white feathers (drawn by hand)
  wings: {
    layer: "behind",
    paint: (a) => {
      // a fan of four feathers per side, from the shoulder out and up; each one a different length,
      // so the layers step apart at the tips. Two tones: the root in shade, the rest in light.
      const spec: [number, number][] = [
        [10, 30],
        [34, 36],
        [58, 34],
        [80, 26],
      ];
      type Quill = { shape: Shape; bx: number; by: number; len: number };
      const fan = (d: 1 | -1, bx: number, by: number): Quill[] =>
        spec.map(([deg, len]) => {
          const r = (deg * Math.PI) / 180;
          const tx = bx + d * len * Math.cos(r);
          const ty = by - len * Math.sin(r);
          const shape = tube([
            [bx, by, 4.4],
            [bx + (tx - bx) * 0.5, by + (ty - by) * 0.5, 3.6],
            [tx, ty, 2.2],
          ]);
          return { shape, bx, by, len };
        });
      const sides: Quill[][] = a.side
        ? [fan(-1, a.cx - 2, a.neck + 2)]
        : [fan(-1, a.cx - 8, a.neck + 2), fan(1, a.cx + 8, a.neck + 2)];
      return sides.flatMap((quills) => {
        const all = any(...quills.map((q) => q.shape));
        return solid(a, all, (x, y) => {
          // the quill that covers this dot: shaded near its root, light toward the tip
          for (const q of quills) if (q.shape(x, y)) return Math.hypot(x - q.bx, y - q.by) < q.len * 0.5 ? FEATHER_D : FEATHER;
          return FEATHER;
        });
      });
    },
  },
  // a mane of spiky fur round the head (the cat's own fur, so the colour follows the coat)
  mane: {
    layer: "behind",
    paint: (a) => {
      const cx = a.cx;
      const cy = a.hTop + 14;
      const rx = 18;
      const ry = 16;
      const inside: Shape = (x, y) => {
        const dx = (x - cx) / rx;
        const dy = (y - cy) / ry;
        const rho = Math.sqrt(dx * dx + dy * dy);
        if (rho < 0.75) return false;
        const th = Math.atan2(dy, dx);
        const u = (((th * 14) / (2 * Math.PI)) % 1 + 1) % 1; // fourteen sharp tufts round the face
        const tooth = 1 - Math.abs(2 * u - 1); // 0 in the gap between two tufts, 1 at a tip
        return rho <= 0.9 + 0.5 * tooth;
      };
      // a shade darker than the head, so the tufts do not melt into a white face (or a black one)
      const light = luminance(a.coat.top) < 0.25;
      const deep = mixHex(a.coat.side, "#4a3c5a", 0.22);
      const mid = mixHex(a.coat.top, "#4a3c5a", 0.14);
      return solid(a, inside, (x, y) => ((x + y) % 3 === 0 ? deep : mid), light ? "#e8e0f0" : OUT);
    },
  },
  // a fan of split tails swaying up behind, in the cat's tail colour, each one with a lighter tip
  tails: {
    layer: "behind",
    paint: (a) => {
      // four thin tails per side, spread like a fan from the rump: gaps between them, pale gold tips
      const fan = (bx: number, by: number, d: -1 | 1): Dot[] => {
        const spec: [number, number][] = [
          [8, 30],
          [24, 34],
          [40, 30],
          [56, 22],
        ];
        return spec.flatMap(([deg, len]) => {
          const t = (deg * Math.PI) / 180;
          const tx = bx + d * len * Math.cos(t);
          const ty = by - len * Math.sin(t);
          const mx = bx + d * len * Math.cos(t) * 0.6;
          const my = by - len * Math.sin(t) * 0.6;
          const body = solid(a, tube([[bx, by, 1.8], [mx, my, 1.5], [tx, ty, 0.9]]), () => a.coat.tail, OUT);
          const tip = solid(a, tube([[mx, my, 1.5], [tx, ty, 0.9]]), () => GOLD_L, null);
          return [...body, ...tip];
        });
      };
      const base = a.side ? a.minX + 2 : a.cx;
      const by = a.maxY - 4;
      if (a.side) return [...fan(base, by, -1)];
      return [...fan(a.cx - 10, by, -1), ...fan(a.cx + 10, by, 1)];
    },
  },
  // two curved bone horns, one on each side of the head (never a hat)
  horns: {
    layer: "front",
    paint: (a) => {
      // each horn leaves the side of the head, bends outward and curls up; the two never touch
      const horn = (d: 1 | -1): Shape =>
        tube([
          [a.cx + d * 10, a.hTop + 6, 2.4],
          [a.cx + d * 17, a.hTop + 1, 2],
          [a.cx + d * 20, a.hTop - 5, 1.5],
          [a.cx + d * 18, a.hTop - 12, 0.8],
        ]);
      const shapes: Shape = a.side ? tube([[a.cx - 2, a.hTop + 2, 2.6], [a.cx - 4, a.hTop - 4, 2], [a.cx - 8, a.hTop - 10, 1]]) : any(horn(-1), horn(1));
      return solid(a, shapes, (_x, y) => (y < a.hTop - 3 ? "#fffaf0" : BONE));
    },
  },
  // dragon wings: a leathery membrane with bony fingers, its outer tips burning orange (one per side)
  dragonwings: {
    layer: "behind",
    paint: (a) => {
      // a big leathery wing per side: bony fingers out from the wrist, and the membrane between them
      // scalloped (its outer edge dips in between two finger tips). Far from the wrist it burns orange.
      const angles = [74, 46, 20];
      const len = [34, 44, 40];
      const sides = ([-1, 1] as const).map((d) => {
        const bx = a.side ? a.cx - 4 : a.cx + d * 8;
        const by = a.neck + 4;
        const tips = angles.map((deg, i) => {
          const r = (deg * Math.PI) / 180;
          return [bx + d * len[i] * Math.cos(r), by - len[i] * Math.sin(r)] as [number, number];
        });
        const membrane: Shape = (x, y) => {
          for (let i = 0; i < tips.length - 1; i++) {
            const p = tips[i];
            const q = tips[i + 1];
            // the scallop: the middle of the outer edge is pulled in toward the wrist
            const mx0 = (p[0] + q[0]) / 2;
            const my0 = (p[1] + q[1]) / 2;
            const mx = mx0 + (bx - mx0) * 0.3;
            const my = my0 + (by - my0) * 0.3;
            if (inTri(x, y, [bx, by], p, [mx, my]) || inTri(x, y, [bx, by], [mx, my], q)) return true;
          }
          return false;
        };
        const ribs = any(...tips.map((t) => tube([[bx, by, 1.2], [t[0], t[1], 0.9]])));
        return { membrane, ribs, bx, by, d };
      });
      const all = any(...sides.map((s) => any(s.membrane, s.ribs)));
      return solid(
        a,
        all,
        (x, y) => {
          const s = sides.find((q) => q.membrane(x, y) || q.ribs(x, y))!;
          if (s.ribs(x, y)) return BONE;
          const far = Math.hypot(x - s.bx, y - s.by) > 30;
          return far ? ((x + y) % 2 ? FIRE : FIRE_L) : DRAGON;
        },
        DRAGON_E,
      );
    },
  },
  // dragon scales: a lattice of green scales with a light edge on the body
  scales: {
    layer: "front",
    paint: (a) =>
      dots(a, (put) => {
        // rows of scales on the body: a dark edge line every third dot, a light spot in each scale
        for (let y = a.neck + 2; y <= a.maxY - 8; y++)
          for (let x = a.minX; x <= a.maxX; x++) {
            if (!a.filled(x, y)) continue;
            // not on the chest plate (the breastplate is worn over the chest): only on the bare sides and back
            if (!a.side && y <= a.maxY - 9 && Math.abs(x - a.cx) <= 11) continue;
            const off = ((y - a.neck) >> 2) % 2 ? 2 : 0;
            if (y % 3 === 0) put(x, y, SCALE);
            else if ((x + off) % 4 === 1 && y % 3 === 1) put(x, y, "#9ee6c8");
          }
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
        ...flame(a.minX - 3, a.maxY + 1, 5, 16),
        ...flame(a.maxX + 3, a.maxY + 1, 5, 16),
        ...flame(a.minX - 6, a.minY + 12, 4, 12),
        ...flame(a.maxX + 6, a.minY + 10, 4, 12),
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
  // a galaxy: a closed golden aura and a band of stars round the whole cat, kept inside the frame
  cosmos: {
    layer: "behind",
    paint: (a) => {
      // a closed ring centred on the frame, so it is never cut off by the frame's edges
      const cx = a.W / 2;
      const cy = a.H / 2;
      const ry0 = Math.min(cy - 3, a.H - 3 - cy);
      const rx0 = Math.min(cx - 3, a.W - 3 - cx);
      const aura: Shape = (x, y) => ell(cx, cy, rx0, ry0)(x, y) && !ell(cx, cy, rx0 - 3, ry0 - 3)(x, y);
      const band: Shape = (x, y) => ell(cx, cy, rx0 - 1, ry0 - 1)(x, y) && !ell(cx, cy, rx0 - 4, ry0 - 4)(x, y);
      return [
        ...solid(a, aura, () => AURA_GOLD, null),
        ...solid(a, band, (x, y) => ((x * 7 + y * 13) % 11 === 0 ? STAR : (x + y) % 2 ? GALAXY : GALAXY_L), null),
      ];
    },
  },
  // star-spangled fur: a scatter of bright star dots over the body (never on the face)
  starfur: {
    layer: "front",
    paint: (a) =>
      dots(a, (put) => {
        for (let y = a.neck + 3; y <= a.maxY - 3; y++)
          for (let x = a.minX; x <= a.maxX; x++) {
            if (!a.filled(x, y) || a.filled(x, y - 1) === false) continue;
            if ((x * 5 + y * 3) % 13 === 0) put(x, y, STAR);
          }
      }),
  },
  // four stars circling the cat on an orbit, inside the frame
  orbit: {
    layer: "front",
    paint: (a) =>
      dots(a, (put) => {
        const cx = (a.minX + a.maxX) / 2;
        const cy = (a.minY + a.maxY) / 2;
        const rx = Math.min(cx - 6, a.W - 6 - cx, (a.maxX - a.minX) / 2 + 10);
        const ry = Math.min(cy - 6, a.H - 6 - cy, (a.maxY - a.minY) / 2 + 8);
        for (const deg of [30, 150, 250, 320]) {
          const r = (deg * Math.PI) / 180;
          spark(put, cx + rx * Math.cos(r), cy + ry * Math.sin(r), true);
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
