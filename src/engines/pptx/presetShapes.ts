// PowerPoint's preset shapes (a:prstGeom prst="…") as outlines: a box (w, h) and its adjust values
// (a:avLst/a:gd, "adj", "adj1"…) become a list of paths made of move/line/curve commands only, so the
// same numbers can be drawn on a <canvas> (slide pictures, PDF), turned into an SVG path (the board,
// the thumbnails, the gallery icons) or checked in a node test. Defaults follow ECMA-376
// presetShapeDefinitions; a few curvy ones (cloud, lightning) are close look-alikes, not exact copies.
// An unknown prst is drawn as a rectangle.

export type Cmd = ["M", number, number] | ["L", number, number] | ["C", number, number, number, number, number, number] | ["Z"];
/** how a path is filled: the shape's color, a darker/lighter shade of it (3-D faces), or not at all */
export type FillMode = "norm" | "darken" | "lighten" | "none";
export interface GeomPath {
  cmds: Cmd[];
  fill: FillMode;
  stroke: boolean;
}
export type Adj = Record<string, number>;
export type GroupKey = "rect" | "basic" | "arrow" | "star" | "callout" | "flow";

/** a yellow handle: where it sits (box coordinates) and the adjust values a drag to (px, py) gives */
export interface AdjHandle {
  x: number;
  y: number;
  set(px: number, py: number): Adj;
}

const D2R = Math.PI / 180;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const fin = (n: number) => (Number.isFinite(n) ? n : 0);

/** builds paths; arcs follow DrawingML's arcTo (from the current point, start angle and sweep, degrees) */
class Pen {
  paths: GeomPath[] = [];
  cur: Cmd[] = [];
  x = 0;
  y = 0;
  start(fill: FillMode = "norm", stroke = true) {
    this.cur = [];
    this.paths.push({ cmds: this.cur, fill, stroke });
    return this;
  }
  M(x: number, y: number) {
    if (!this.paths.length) this.start();
    this.cur.push(["M", fin(x), fin(y)]);
    this.x = x;
    this.y = y;
    return this;
  }
  L(x: number, y: number) {
    this.cur.push(["L", fin(x), fin(y)]);
    this.x = x;
    this.y = y;
    return this;
  }
  C(x1: number, y1: number, x2: number, y2: number, x: number, y: number) {
    this.cur.push(["C", fin(x1), fin(y1), fin(x2), fin(y2), fin(x), fin(y)]);
    this.x = x;
    this.y = y;
    return this;
  }
  Z() {
    this.cur.push(["Z"]);
    return this;
  }
  /** an elliptic arc from the current point, which lies on the ellipse at `st` degrees */
  arc(rx: number, ry: number, st: number, sw: number) {
    const a0 = st * D2R;
    const cx = this.x - rx * Math.cos(a0);
    const cy = this.y - ry * Math.sin(a0);
    const n = Math.max(1, Math.ceil(Math.abs(sw) / 90));
    const step = (sw * D2R) / n;
    const k = (4 / 3) * Math.tan(step / 4);
    let a = a0;
    for (let i = 0; i < n; i++) {
      const b = a + step;
      const [ca, sa, cb, sb] = [Math.cos(a), Math.sin(a), Math.cos(b), Math.sin(b)];
      this.C(cx + rx * (ca - k * sa), cy + ry * (sa + k * ca), cx + rx * (cb + k * sb), cy + ry * (sb - k * cb), cx + rx * cb, cy + ry * sb);
      a = b;
    }
    return this;
  }
  ellipse(cx: number, cy: number, rx: number, ry: number) {
    return this.M(cx + rx, cy).arc(rx, ry, 0, 360).Z();
  }
  /** a closed polygon from x, y pairs */
  poly(pts: number[]) {
    this.M(pts[0], pts[1]);
    for (let i = 2; i < pts.length; i += 2) this.L(pts[i], pts[i + 1]);
    return this.Z();
  }
}

interface Env {
  w: number;
  h: number;
  ss: number;
  /** an adjust value (the shape's own or the default) */
  a(name: string): number;
}

interface Def {
  name: string;
  group: GroupKey;
  adj?: Adj;
  draw(p: Pen, e: Env): void;
  handle?(e: Env): AdjHandle;
}

// ── shared outlines ─────────────────────────────

function roundRectPath(p: Pen, w: number, h: number, tl: number, tr: number, br: number, bl: number) {
  p.M(0, tl);
  p.arc(tl, tl, 180, 90).L(w - tr, 0);
  p.arc(tr, tr, 270, 90).L(w, h - br);
  p.arc(br, br, 0, 90).L(bl, h);
  p.arc(bl, bl, 90, 90).Z();
}

function star(p: Pen, n: number, ratio: number, cx: number, cy: number, rx: number, ry: number, startDeg = -90) {
  const pts: number[] = [];
  for (let i = 0; i < n * 2; i++) {
    const t = (startDeg + (i * 180) / n) * D2R;
    const r = i % 2 ? ratio : 1;
    pts.push(cx + rx * r * Math.cos(t), cy + ry * r * Math.sin(t));
  }
  p.poly(pts);
}

function starDef(name: string, n: number, adj: number, hf = 100000, vf = 100000, startDeg = -90): Def {
  const geo = (e: Env) => {
    const rx = (e.w / 2) * (hf / 100000);
    const ry = (e.h / 2) * (vf / 100000);
    const cy = (e.h / 2) * (vf / 100000);
    return { rx, ry, cy, ratio: clamp(e.a("adj"), 0, 50000) / 50000 };
  };
  return {
    name,
    group: "star",
    adj: { adj },
    draw(p, e) {
      const g = geo(e);
      star(p, n, g.ratio, e.w / 2, g.cy, g.rx, g.ry, startDeg);
    },
    handle(e) {
      const g = geo(e);
      return { x: e.w / 2, y: g.cy - g.ry * g.ratio, set: (_x, py) => ({ adj: Math.round(clamp(((g.cy - py) / (g.ry || 1)) * 50000, 0, 50000)) }) };
    },
  };
}

/** rectangle or rounded rectangle with a pointed tail toward (adj1, adj2) */
function rectCallout(p: Pen, e: Env, r: number) {
  const { w, h } = e;
  const tx = w / 2 + (w * e.a("adj1")) / 100000;
  const ty = h / 2 + (h * e.a("adj2")) / 100000;
  const inside = tx >= 0 && tx <= w && ty >= 0 && ty <= h;
  const dxn = (tx - w / 2) / (w || 1);
  const dyn = (ty - h / 2) / (h || 1);
  const side = inside ? "" : Math.abs(dyn) > Math.abs(dxn) ? (dyn < 0 ? "t" : "b") : dxn < 0 ? "l" : "r";
  const bx = tx < w / 2 ? [(w * 2) / 12, (w * 5) / 12] : [(w * 7) / 12, (w * 10) / 12];
  const by = ty < h / 2 ? [(h * 2) / 12, (h * 5) / 12] : [(h * 7) / 12, (h * 10) / 12];
  p.M(0, r).arc(r, r, 180, 90);
  if (side === "t") p.L(bx[0], 0).L(tx, ty).L(bx[1], 0);
  p.L(w - r, 0).arc(r, r, 270, 90);
  if (side === "r") p.L(w, by[0]).L(tx, ty).L(w, by[1]);
  p.L(w, h - r).arc(r, r, 0, 90);
  if (side === "b") p.L(bx[1], h).L(tx, ty).L(bx[0], h);
  p.L(r, h).arc(r, r, 90, 90);
  if (side === "l") p.L(0, by[1]).L(tx, ty).L(0, by[0]);
  p.Z();
}

const calloutHandle = (e: Env): AdjHandle => ({
  x: e.w / 2 + (e.w * e.a("adj1")) / 100000,
  y: e.h / 2 + (e.h * e.a("adj2")) / 100000,
  set: (px, py) => ({ adj1: Math.round(((px - e.w / 2) / (e.w || 1)) * 100000), adj2: Math.round(((py - e.h / 2) / (e.h || 1)) * 100000) }),
});

/** a handle that slides along the top edge: adj = distance from the left (or right) edge / ss */
const topHandle = (e: Env, name: string, max: number, fromRight = false, y = 0, base = e.ss): AdjHandle => {
  const d = (base * clamp(e.a(name), 0, max)) / 100000;
  return {
    x: fromRight ? e.w - d : d,
    y,
    set: (px) => ({ [name]: Math.round(clamp(((fromRight ? e.w - px : px) / (base || 1)) * 100000, 0, max)) }),
  };
};
/** the same along the left edge, from the top (or bottom) */
const sideHandle = (e: Env, name: string, max: number, fromBottom = false, x = 0, base = e.ss): AdjHandle => {
  const d = (base * clamp(e.a(name), 0, max)) / 100000;
  return {
    x,
    y: fromBottom ? e.h - d : d,
    set: (_px, py) => ({ [name]: Math.round(clamp(((fromBottom ? e.h - py : py) / (base || 1)) * 100000, 0, max)) }),
  };
};

const f21 = (v: number, size: number) => (v * size) / 21600;

// ── the shapes ─────────────────────────────

const DEFS: Record<string, Def> = {
  // 사각형
  rect: { name: "사각형", group: "rect", draw: (p, { w, h }) => void p.poly([0, 0, w, 0, w, h, 0, h]) },
  roundRect: {
    name: "둥근 사각형",
    group: "rect",
    adj: { adj: 16667 },
    draw(p, e) {
      const r = (e.ss * clamp(e.a("adj"), 0, 50000)) / 100000;
      roundRectPath(p, e.w, e.h, r, r, r, r);
    },
    handle: (e) => topHandle(e, "adj", 50000),
  },
  snip1Rect: {
    name: "한쪽 모서리가 잘린 사각형",
    group: "rect",
    adj: { adj: 16667 },
    draw(p, e) {
      const d = (e.ss * clamp(e.a("adj"), 0, 50000)) / 100000;
      p.poly([0, 0, e.w - d, 0, e.w, d, e.w, e.h, 0, e.h]);
    },
    handle: (e) => topHandle(e, "adj", 50000, true),
  },
  snip2SameRect: {
    name: "위쪽 모서리가 잘린 사각형",
    group: "rect",
    adj: { adj1: 16667, adj2: 0 },
    draw(p, e) {
      const t = (e.ss * clamp(e.a("adj1"), 0, 50000)) / 100000;
      const b = (e.ss * clamp(e.a("adj2"), 0, 50000)) / 100000;
      p.poly([t, 0, e.w - t, 0, e.w, t, e.w, e.h - b, e.w - b, e.h, b, e.h, 0, e.h - b, 0, t]);
    },
    handle: (e) => topHandle(e, "adj1", 50000, true),
  },
  round1Rect: {
    name: "한쪽 모서리가 둥근 사각형",
    group: "rect",
    adj: { adj: 16667 },
    draw(p, e) {
      const r = (e.ss * clamp(e.a("adj"), 0, 50000)) / 100000;
      roundRectPath(p, e.w, e.h, 0, r, 0, 0);
    },
    handle: (e) => topHandle(e, "adj", 50000, true),
  },
  round2SameRect: {
    name: "위쪽 모서리가 둥근 사각형",
    group: "rect",
    adj: { adj1: 16667, adj2: 0 },
    draw(p, e) {
      const t = (e.ss * clamp(e.a("adj1"), 0, 50000)) / 100000;
      const b = (e.ss * clamp(e.a("adj2"), 0, 50000)) / 100000;
      roundRectPath(p, e.w, e.h, t, t, b, b);
    },
    handle: (e) => topHandle(e, "adj1", 50000, true),
  },
  frame: {
    name: "액자",
    group: "rect",
    adj: { adj1: 12500 },
    draw(p, e) {
      const d = (e.ss * clamp(e.a("adj1"), 0, 50000)) / 100000;
      p.poly([0, 0, e.w, 0, e.w, e.h, 0, e.h]);
      p.poly([d, d, d, e.h - d, e.w - d, e.h - d, e.w - d, d]);
    },
    handle: (e) => sideHandle(e, "adj1", 50000, false, 0),
  },

  // 기본 도형
  ellipse: { name: "타원", group: "basic", draw: (p, { w, h }) => void p.ellipse(w / 2, h / 2, w / 2, h / 2) },
  triangle: {
    name: "삼각형",
    group: "basic",
    adj: { adj: 50000 },
    draw(p, e) {
      const x = (e.w * clamp(e.a("adj"), 0, 100000)) / 100000;
      p.poly([x, 0, e.w, e.h, 0, e.h]);
    },
    handle: (e) => topHandle(e, "adj", 100000, false, 0, e.w),
  },
  rtTriangle: { name: "직각 삼각형", group: "basic", draw: (p, { w, h }) => void p.poly([0, 0, w, h, 0, h]) },
  parallelogram: {
    name: "평행 사변형",
    group: "basic",
    adj: { adj: 25000 },
    draw(p, e) {
      const x = (e.ss * clamp(e.a("adj"), 0, (100000 * e.w) / e.ss)) / 100000;
      p.poly([0, e.h, x, 0, e.w, 0, e.w - x, e.h]);
    },
    handle: (e) => topHandle(e, "adj", (100000 * e.w) / e.ss),
  },
  trapezoid: {
    name: "사다리꼴",
    group: "basic",
    adj: { adj: 25000 },
    draw(p, e) {
      const x = (e.ss * clamp(e.a("adj"), 0, (50000 * e.w) / e.ss)) / 100000;
      p.poly([0, e.h, x, 0, e.w - x, 0, e.w, e.h]);
    },
    handle: (e) => topHandle(e, "adj", (50000 * e.w) / e.ss),
  },
  diamond: { name: "다이아몬드", group: "basic", draw: (p, { w, h }) => void p.poly([w / 2, 0, w, h / 2, w / 2, h, 0, h / 2]) },
  pentagon: {
    name: "오각형",
    group: "basic",
    draw: (p, { w, h }) => void p.poly([w / 2, 0, w, h * 0.382, w * 0.809, h, w * 0.191, h, 0, h * 0.382]),
  },
  hexagon: {
    name: "육각형",
    group: "basic",
    adj: { adj: 25000 },
    draw(p, e) {
      const x = (e.ss * clamp(e.a("adj"), 0, (50000 * e.w) / e.ss)) / 100000;
      p.poly([0, e.h / 2, x, 0, e.w - x, 0, e.w, e.h / 2, e.w - x, e.h, x, e.h]);
    },
    handle: (e) => topHandle(e, "adj", (50000 * e.w) / e.ss),
  },
  octagon: {
    name: "팔각형",
    group: "basic",
    adj: { adj: 29289 },
    draw(p, e) {
      const x = (e.ss * clamp(e.a("adj"), 0, 50000)) / 100000;
      const { w, h } = e;
      p.poly([0, x, x, 0, w - x, 0, w, x, w, h - x, w - x, h, x, h, 0, h - x]);
    },
    handle: (e) => topHandle(e, "adj", 50000),
  },
  plus: {
    name: "더하기 기호",
    group: "basic",
    adj: { adj: 25000 },
    draw(p, e) {
      const x = (e.ss * clamp(e.a("adj"), 0, 50000)) / 100000;
      const { w, h } = e;
      p.poly([0, x, x, x, x, 0, w - x, 0, w - x, x, w, x, w, h - x, w - x, h - x, w - x, h, x, h, x, h - x, 0, h - x]);
    },
    handle: (e) => sideHandle(e, "adj", 50000),
  },
  donut: {
    name: "도넛",
    group: "basic",
    adj: { adj: 25000 },
    draw(p, e) {
      const d = (e.ss * clamp(e.a("adj"), 0, 50000)) / 100000;
      const { w, h } = e;
      p.ellipse(w / 2, h / 2, w / 2, h / 2);
      p.ellipse(w / 2, h / 2, Math.max(0, w / 2 - d), Math.max(0, h / 2 - d));
    },
    handle: (e) => topHandle(e, "adj", 50000, false, e.h / 2),
  },
  noSmoking: {
    name: "금지 표시",
    group: "basic",
    adj: { adj: 18750 },
    draw(p, e) {
      const d = (e.ss * clamp(e.a("adj"), 0, 50000)) / 100000;
      const { w, h } = e;
      const cx = w / 2;
      const cy = h / 2;
      p.ellipse(cx, cy, w / 2, h / 2);
      const rx = Math.max(0, w / 2 - d);
      const ry = Math.max(0, h / 2 - d);
      if (!rx || !ry) return;
      // in unit-circle space: the bar runs along (1,1) and is d thick
      const t = Math.min(0.95, d / 2 / Math.min(rx, ry));
      const s = Math.sqrt(1 - t * t);
      const dir = [Math.SQRT1_2, Math.SQRT1_2];
      for (const sign of [1, -1]) {
        const n = [sign * Math.SQRT1_2, -sign * Math.SQRT1_2];
        const p1 = [t * n[0] + s * dir[0], t * n[1] + s * dir[1]];
        const p2 = [t * n[0] - s * dir[0], t * n[1] - s * dir[1]];
        const a1 = Math.atan2(p1[1], p1[0]) / D2R;
        const a2 = Math.atan2(p2[1], p2[0]) / D2R;
        let sw = (((a2 - a1) % 360) + 360) % 360;
        const mid = (a1 + sw / 2) * D2R;
        if (Math.cos(mid) * n[0] + Math.sin(mid) * n[1] < 0) sw -= 360;
        p.M(cx + rx * p1[0], cy + ry * p1[1]).arc(rx, ry, a1, sw).Z();
      }
    },
    handle: (e) => topHandle(e, "adj", 50000, false, e.h / 2),
  },
  arc: {
    name: "원호",
    group: "basic",
    adj: { adj1: 16200000, adj2: 0 },
    draw(p, e) {
      const { w, h } = e;
      const st = e.a("adj1") / 60000;
      const sw = ((((e.a("adj2") / 60000 - st) % 360) + 360) % 360) || 360;
      const sx = w / 2 + (w / 2) * Math.cos(st * D2R);
      const sy = h / 2 + (h / 2) * Math.sin(st * D2R);
      p.start("norm", false).M(sx, sy).arc(w / 2, h / 2, st, sw).L(w / 2, h / 2).Z();
      p.start("none", true).M(sx, sy).arc(w / 2, h / 2, st, sw);
    },
  },
  can: {
    name: "원통",
    group: "basic",
    adj: { adj: 25000 },
    draw(p, e) {
      const { w, h } = e;
      const y1 = (e.ss * clamp(e.a("adj"), 0, (50000 * h) / e.ss)) / 200000;
      p.start().M(0, y1).L(0, h - y1).arc(w / 2, y1, 180, -180).L(w, y1).arc(w / 2, y1, 0, -180).Z();
      p.start("lighten").ellipse(w / 2, y1, w / 2, y1);
    },
    handle: (e) => {
      const max = (50000 * e.h) / e.ss;
      const y = (e.ss * clamp(e.a("adj"), 0, max)) / 100000;
      return { x: e.w / 2, y, set: (_x, py) => ({ adj: Math.round(clamp((py / e.ss) * 100000, 0, max)) }) };
    },
  },
  cube: {
    name: "정육면체",
    group: "basic",
    adj: { adj: 25000 },
    draw(p, e) {
      const { w, h } = e;
      const d = (e.ss * clamp(e.a("adj"), 0, 100000)) / 100000;
      p.start().poly([0, d, w - d, d, w - d, h, 0, h]);
      p.start("lighten").poly([0, d, d, 0, w, 0, w - d, d]);
      p.start("darken").poly([w - d, d, w, 0, w, h - d, w - d, h]);
    },
    handle: (e) => sideHandle(e, "adj", 100000),
  },
  heart: {
    name: "하트",
    group: "basic",
    draw(p, { w, h }) {
      const hc = w / 2;
      const dx1 = (w * 49) / 48;
      const dx2 = (w * 10) / 48;
      const y1 = -h / 3;
      p.M(hc, h / 4)
        .C(hc + dx2, y1, hc + dx1, h / 4, hc, h)
        .C(hc - dx1, h / 4, hc - dx2, y1, hc, h / 4)
        .Z();
    },
  },
  lightningBolt: {
    name: "번개",
    group: "basic",
    draw(p, { w, h }) {
      const pts = [8472, 0, 12860, 6080, 11050, 6797, 16577, 12007, 14767, 12877, 21600, 21600, 10012, 14915, 12222, 13987, 5022, 9705, 7602, 8382, 0, 3890];
      p.poly(pts.map((v, i) => f21(v, i % 2 ? h : w)));
    },
  },
  cloud: {
    name: "구름",
    group: "basic",
    draw(p, { w, h }) {
      const cx = w / 2;
      const cy = h / 2;
      const rx = w * 0.39;
      const ry = h * 0.37;
      const bulge = [1.3, 1.22, 1.34, 1.25, 1.32, 1.2, 1.33, 1.24, 1.3, 1.22];
      const n = bulge.length;
      const at = (deg: number, s: number) => [cx + rx * s * Math.cos(deg * D2R), cy + ry * s * Math.sin(deg * D2R)];
      const step = 360 / n;
      const p0 = at(-90, 1);
      p.M(p0[0], p0[1]);
      for (let i = 0; i < n; i++) {
        const a = -90 + i * step;
        const b = a + step;
        const c1 = at(a + step * 0.12, bulge[i]);
        const c2 = at(b - step * 0.12, bulge[i]);
        const q = at(b, 1);
        p.C(c1[0], c1[1], c2[0], c2[1], q[0], q[1]);
      }
      p.Z();
    },
  },

  // 화살표
  rightArrow: {
    name: "오른쪽 화살표",
    group: "arrow",
    adj: { adj1: 50000, adj2: 50000 },
    draw(p, e) {
      const { w, h } = e;
      const dy = (h * clamp(e.a("adj1"), 0, 100000)) / 200000;
      const x1 = w - (e.ss * clamp(e.a("adj2"), 0, (100000 * w) / e.ss)) / 100000;
      p.poly([0, h / 2 - dy, x1, h / 2 - dy, x1, 0, w, h / 2, x1, h, x1, h / 2 + dy, 0, h / 2 + dy]);
    },
    handle: (e) => topHandle(e, "adj2", (100000 * e.w) / e.ss, true),
  },
  leftArrow: {
    name: "왼쪽 화살표",
    group: "arrow",
    adj: { adj1: 50000, adj2: 50000 },
    draw(p, e) {
      const { w, h } = e;
      const dy = (h * clamp(e.a("adj1"), 0, 100000)) / 200000;
      const x1 = (e.ss * clamp(e.a("adj2"), 0, (100000 * w) / e.ss)) / 100000;
      p.poly([w, h / 2 - dy, x1, h / 2 - dy, x1, 0, 0, h / 2, x1, h, x1, h / 2 + dy, w, h / 2 + dy]);
    },
    handle: (e) => topHandle(e, "adj2", (100000 * e.w) / e.ss),
  },
  upArrow: {
    name: "위쪽 화살표",
    group: "arrow",
    adj: { adj1: 50000, adj2: 50000 },
    draw(p, e) {
      const { w, h } = e;
      const dx = (w * clamp(e.a("adj1"), 0, 100000)) / 200000;
      const y1 = (e.ss * clamp(e.a("adj2"), 0, (100000 * h) / e.ss)) / 100000;
      p.poly([w / 2 - dx, h, w / 2 - dx, y1, 0, y1, w / 2, 0, w, y1, w / 2 + dx, y1, w / 2 + dx, h]);
    },
    handle: (e) => sideHandle(e, "adj2", (100000 * e.h) / e.ss),
  },
  downArrow: {
    name: "아래쪽 화살표",
    group: "arrow",
    adj: { adj1: 50000, adj2: 50000 },
    draw(p, e) {
      const { w, h } = e;
      const dx = (w * clamp(e.a("adj1"), 0, 100000)) / 200000;
      const y1 = h - (e.ss * clamp(e.a("adj2"), 0, (100000 * h) / e.ss)) / 100000;
      p.poly([w / 2 - dx, 0, w / 2 - dx, y1, 0, y1, w / 2, h, w, y1, w / 2 + dx, y1, w / 2 + dx, 0]);
    },
    handle: (e) => sideHandle(e, "adj2", (100000 * e.h) / e.ss, true),
  },
  leftRightArrow: {
    name: "왼쪽/오른쪽 화살표",
    group: "arrow",
    adj: { adj1: 50000, adj2: 50000 },
    draw(p, e) {
      const { w, h } = e;
      const dy = (h * clamp(e.a("adj1"), 0, 100000)) / 200000;
      const x = (e.ss * clamp(e.a("adj2"), 0, (50000 * w) / e.ss)) / 100000;
      p.poly([0, h / 2, x, 0, x, h / 2 - dy, w - x, h / 2 - dy, w - x, 0, w, h / 2, w - x, h, w - x, h / 2 + dy, x, h / 2 + dy, x, h]);
    },
    handle: (e) => topHandle(e, "adj2", (50000 * e.w) / e.ss),
  },
  upDownArrow: {
    name: "위쪽/아래쪽 화살표",
    group: "arrow",
    adj: { adj1: 50000, adj2: 50000 },
    draw(p, e) {
      const { w, h } = e;
      const dx = (w * clamp(e.a("adj1"), 0, 100000)) / 200000;
      const y = (e.ss * clamp(e.a("adj2"), 0, (50000 * h) / e.ss)) / 100000;
      p.poly([w / 2, 0, w, y, w / 2 + dx, y, w / 2 + dx, h - y, w, h - y, w / 2, h, 0, h - y, w / 2 - dx, h - y, w / 2 - dx, y, 0, y]);
    },
    handle: (e) => sideHandle(e, "adj2", (50000 * e.h) / e.ss),
  },
  notchedRightArrow: {
    name: "톱니 모양의 오른쪽 화살표",
    group: "arrow",
    adj: { adj1: 50000, adj2: 50000 },
    draw(p, e) {
      const { w, h } = e;
      const dy = (h * clamp(e.a("adj1"), 0, 100000)) / 200000;
      const dx = (e.ss * clamp(e.a("adj2"), 0, (100000 * w) / e.ss)) / 100000;
      const x1 = w - dx;
      const xn = h ? (dy * dx) / (h / 2) : 0;
      p.poly([0, h / 2 - dy, x1, h / 2 - dy, x1, 0, w, h / 2, x1, h, x1, h / 2 + dy, 0, h / 2 + dy, xn, h / 2]);
    },
    handle: (e) => topHandle(e, "adj2", (100000 * e.w) / e.ss, true),
  },
  chevron: {
    name: "갈매기형 수장",
    group: "arrow",
    adj: { adj: 50000 },
    draw(p, e) {
      const { w, h } = e;
      const x = (e.ss * clamp(e.a("adj"), 0, (100000 * w) / e.ss)) / 100000;
      p.poly([0, 0, w - x, 0, w, h / 2, w - x, h, 0, h, x, h / 2]);
    },
    handle: (e) => topHandle(e, "adj", (100000 * e.w) / e.ss, true),
  },
  homePlate: {
    name: "오각형 화살표",
    group: "arrow",
    adj: { adj: 50000 },
    draw(p, e) {
      const { w, h } = e;
      const x = w - (e.ss * clamp(e.a("adj"), 0, (100000 * w) / e.ss)) / 100000;
      p.poly([0, 0, x, 0, w, h / 2, x, h, 0, h]);
    },
    handle: (e) => topHandle(e, "adj", (100000 * e.w) / e.ss, true),
  },

  // 별
  star4: starDef("포인트가 4개인 별", 4, 12500),
  star5: starDef("포인트가 5개인 별", 5, 19098, 105146, 110557),
  star6: starDef("포인트가 6개인 별", 6, 28868, 115470),
  star8: starDef("포인트가 8개인 별", 8, 37500),
  star10: starDef("포인트가 10개인 별", 10, 42533, 105146, 100000, 0),
  star12: starDef("포인트가 12개인 별", 12, 37500),

  // 말풍선
  wedgeRectCallout: {
    name: "사각형 설명선",
    group: "callout",
    adj: { adj1: -20833, adj2: 62500 },
    draw: (p, e) => rectCallout(p, e, 0),
    handle: calloutHandle,
  },
  wedgeRoundRectCallout: {
    name: "모서리가 둥근 사각형 설명선",
    group: "callout",
    adj: { adj1: -20833, adj2: 62500, adj3: 16667 },
    draw: (p, e) => rectCallout(p, e, (e.ss * clamp(e.a("adj3"), 0, 50000)) / 100000),
    handle: calloutHandle,
  },
  wedgeEllipseCallout: {
    name: "타원형 설명선",
    group: "callout",
    adj: { adj1: -20833, adj2: 62500 },
    draw(p, e) {
      const { w, h } = e;
      const rx = w / 2;
      const ry = h / 2;
      const tx = w / 2 + (w * e.a("adj1")) / 100000;
      const ty = h / 2 + (h * e.a("adj2")) / 100000;
      const ux = rx ? (tx - rx) / rx : 0;
      const uy = ry ? (ty - ry) / ry : 0;
      if (ux * ux + uy * uy <= 1) {
        p.ellipse(rx, ry, rx, ry);
        return;
      }
      const phi = Math.atan2(uy, ux) / D2R;
      const st = phi + 11;
      p.M(rx + rx * Math.cos(st * D2R), ry + ry * Math.sin(st * D2R))
        .arc(rx, ry, st, 338)
        .L(tx, ty)
        .Z();
    },
    handle: calloutHandle,
  },

  // 순서도
  flowChartProcess: { name: "순서도: 처리", group: "flow", draw: (p, { w, h }) => void p.poly([0, 0, w, 0, w, h, 0, h]) },
  flowChartAlternateProcess: {
    name: "순서도: 대체 처리",
    group: "flow",
    draw(p, { w, h, ss }) {
      const r = ss / 6;
      roundRectPath(p, w, h, r, r, r, r);
    },
  },
  flowChartDecision: { name: "순서도: 판단", group: "flow", draw: (p, { w, h }) => void p.poly([w / 2, 0, w, h / 2, w / 2, h, 0, h / 2]) },
  flowChartInputOutput: { name: "순서도: 데이터", group: "flow", draw: (p, { w, h }) => void p.poly([0, h, w / 5, 0, w, 0, (w * 4) / 5, h]) },
  flowChartPredefinedProcess: {
    name: "순서도: 미리 정의된 처리",
    group: "flow",
    draw(p, { w, h }) {
      p.start().poly([0, 0, w, 0, w, h, 0, h]);
      p.start("none").M(w / 8, 0).L(w / 8, h).M((w * 7) / 8, 0).L((w * 7) / 8, h);
    },
  },
  flowChartDocument: {
    name: "순서도: 문서",
    group: "flow",
    draw(p, { w, h }) {
      p.M(0, 0)
        .L(w, 0)
        .L(w, f21(17322, h))
        .C(f21(10800, w), f21(17322, h), f21(10800, w), f21(23922, h), 0, f21(20172, h))
        .Z();
    },
  },
  flowChartTerminator: {
    name: "순서도: 수행의 시작/종료",
    group: "flow",
    draw(p, { w, h }) {
      const rx = f21(3475, w);
      const ry = h / 2;
      p.M(rx, 0).L(w - rx, 0).arc(rx, ry, 270, 180).L(rx, h).arc(rx, ry, 90, 180).Z();
    },
  },
  flowChartPreparation: {
    name: "순서도: 준비",
    group: "flow",
    draw: (p, { w, h }) => void p.poly([0, h / 2, w / 5, 0, (w * 4) / 5, 0, w, h / 2, (w * 4) / 5, h, w / 5, h]),
  },
  flowChartManualInput: { name: "순서도: 수동 입력", group: "flow", draw: (p, { w, h }) => void p.poly([0, h / 5, w, 0, w, h, 0, h]) },
  flowChartManualOperation: {
    name: "순서도: 수동 연산",
    group: "flow",
    draw: (p, { w, h }) => void p.poly([0, 0, w, 0, (w * 4) / 5, h, w / 5, h]),
  },
  flowChartConnector: { name: "순서도: 연결자", group: "flow", draw: (p, { w, h }) => void p.ellipse(w / 2, h / 2, w / 2, h / 2) },
  flowChartDelay: {
    name: "순서도: 지연",
    group: "flow",
    draw: (p, { w, h }) => void p.M(0, 0).L(w / 2, 0).arc(w / 2, h / 2, 270, 180).L(0, h).Z(),
  },
  flowChartMerge: { name: "순서도: 병합", group: "flow", draw: (p, { w, h }) => void p.poly([0, 0, w, 0, w / 2, h]) },
  flowChartExtract: { name: "순서도: 추출", group: "flow", draw: (p, { w, h }) => void p.poly([w / 2, 0, w, h, 0, h]) },

  // lines drawn as an sp (other programs do this); not in the gallery
  line: { name: "선", group: "basic", draw: (p, { w, h }) => void p.start("none").M(0, 0).L(w, h) },
  straightConnector1: { name: "직선 연결선", group: "basic", draw: (p, { w, h }) => void p.start("none").M(0, 0).L(w, h) },
};

// ── public ─────────────────────────────

export const GROUP_LABEL: Record<GroupKey, string> = { rect: "사각형", basic: "기본 도형", arrow: "화살표", star: "별", callout: "말풍선", flow: "순서도" };
const NOT_IN_GALLERY = new Set(["line", "straightConnector1"]);

/** the gallery: shape names per group, in order */
export const PRESET_GROUPS: { key: GroupKey; label: string; items: string[] }[] = (Object.keys(GROUP_LABEL) as GroupKey[]).map((key) => ({
  key,
  label: GROUP_LABEL[key],
  items: Object.keys(DEFS).filter((n) => DEFS[n].group === key && !NOT_IN_GALLERY.has(n)),
}));

/** every preset this file draws */
export const PRESET_NAMES: string[] = Object.keys(DEFS);

export const hasPreset = (prst: string) => Object.prototype.hasOwnProperty.call(DEFS, prst);

/** the Korean name PowerPoint shows for a preset ("둥근 사각형"…); the prst itself when unknown */
export const presetLabel = (prst: string) => (hasPreset(prst) ? DEFS[prst].name : prst);

/** a preset's default adjust values (ECMA-376) */
export const presetDefaults = (prst: string): Adj => ({ ...(hasPreset(prst) ? DEFS[prst].adj ?? {} : {}) });

function env(prst: string, w: number, h: number, adj?: Adj): Env {
  const def = DEFS[prst];
  const ww = Math.max(0, fin(w));
  const hh = Math.max(0, fin(h));
  return {
    w: ww,
    h: hh,
    ss: Math.max(1e-9, Math.min(ww, hh)),
    a: (name) => {
      const v = adj?.[name] ?? (name === "adj" ? adj?.adj1 : name === "adj1" ? adj?.adj : undefined) ?? def?.adj?.[name] ?? 0;
      return fin(v);
    },
  };
}

/** a preset's outline in a w×h box; an unknown prst is a rectangle */
export function presetGeometry(prst: string, w: number, h: number, adj?: Adj): GeomPath[] {
  const key = hasPreset(prst) ? prst : "rect";
  const p = new Pen();
  DEFS[key].draw(p, env(key, w, h, adj));
  return p.paths;
}

/** the yellow handle for a shape's first adjust value(s), or null when it has none */
export function presetHandle(prst: string, w: number, h: number, adj?: Adj): AdjHandle | null {
  const def = hasPreset(prst) ? DEFS[prst] : null;
  if (!def?.handle || w <= 0 || h <= 0) return null;
  return def.handle(env(prst, w, h, adj));
}

/** commands as an SVG path "d" */
export function toSvgPath(cmds: Cmd[]): string {
  const r = (n: number) => String(Math.round(n * 100) / 100);
  return cmds.map((c) => (c[0] === "Z" ? "Z" : `${c[0]}${c.slice(1).map((n) => r(n as number)).join(" ")}`)).join("");
}

/** replays commands on a canvas context or a Path2D */
export function tracePath(ctx: { moveTo(x: number, y: number): void; lineTo(x: number, y: number): void; bezierCurveTo(a: number, b: number, c: number, d: number, e: number, f: number): void; closePath(): void }, cmds: Cmd[]) {
  for (const c of cmds) {
    if (c[0] === "M") ctx.moveTo(c[1], c[2]);
    else if (c[0] === "L") ctx.lineTo(c[1], c[2]);
    else if (c[0] === "C") ctx.bezierCurveTo(c[1], c[2], c[3], c[4], c[5], c[6]);
    else ctx.closePath();
  }
}

/** the shade drawn over a darken/lighten face */
export const SHADE: Record<FillMode, string | null> = { norm: null, none: null, darken: "rgba(0,0,0,0.22)", lighten: "rgba(255,255,255,0.32)" };

/** shapes the board draws with plain CSS (no outline needed) */
export const isPlainGeom = (prst: string) => prst === "" || prst === "rect" || prst === "custom" || !hasPreset(prst);
