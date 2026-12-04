// A shape's line and fill look: line color · width · dash (a:prstDash) · arrow ends (a:headEnd /
// a:tailEnd), fill transparency (a:alpha inside the solid fill), no fill / no line (a:noFill), and a
// drop shadow (a:effectLst/a:outerShdw). Reading is pure functions on the shape's XML (model.ts calls
// them); writing goes through Deck._editShape so each change is one undo step and only that shape's
// XML changes. Values other programs write (any prstDash, schemeClr shadows…) are read too.
//
// Schema order kept so PowerPoint opens the file:
//   p:spPr = xfrm?, (custGeom | prstGeom)?, (fill)?, ln?, (effectLst | effectDag)?, scene3d?, sp3d?, extLst?
//   a:ln   = (fill)?, (prstDash | custDash)?, (round | bevel | miter)?, headEnd?, tailEnd?, extLst?
//   a:effectLst = blur?, fillOverlay?, glow?, innerShdw?, outerShdw?, prstShdw?, reflection?, softEdge?
import type { Cmd } from "./presetShapes.ts";
import type { Deck } from "./model.ts";

const A = "http://schemas.openxmlformats.org/drawingml/2006/main";

export type LineDash =
  | "solid"
  | "dot"
  | "dash"
  | "lgDash"
  | "dashDot"
  | "lgDashDot"
  | "lgDashDotDot"
  | "sysDash"
  | "sysDot"
  | "sysDashDot"
  | "sysDashDotDot";
export type ArrowEnd = "none" | "triangle" | "arrow" | "stealth" | "oval" | "diamond";

export interface Shadow {
  /** css color (rgba when it has an alpha) */
  color: string;
  /** EMU */
  blur: number;
  /** EMU */
  dist: number;
  /** degrees, clockwise from →  */
  dir: number;
}

/** dash patterns in line widths (as PowerPoint draws them) */
const DASH: Record<LineDash, number[]> = {
  solid: [],
  dot: [1, 3],
  dash: [4, 3],
  lgDash: [8, 3],
  dashDot: [4, 3, 1, 3],
  lgDashDot: [8, 3, 1, 3],
  lgDashDotDot: [8, 3, 1, 3, 1, 3],
  sysDash: [3, 1],
  sysDot: [1, 1],
  sysDashDot: [3, 1, 1, 1],
  sysDashDotDot: [3, 1, 1, 1, 1, 1],
};
const ARROWS: ArrowEnd[] = ["none", "triangle", "arrow", "stealth", "oval", "diamond"];

/** the choices the panel offers (Korean labels) */
export const DASH_CHOICES: [LineDash, string][] = [
  ["solid", "실선"],
  ["sysDot", "둥근 점선"],
  ["sysDash", "사각 점선"],
  ["dash", "파선"],
  ["dashDot", "파선-점선"],
  ["lgDash", "긴 파선"],
];
export const ARROW_CHOICES: [ArrowEnd, string][] = [
  ["none", "없음"],
  ["triangle", "삼각형"],
  ["arrow", "열린 화살표"],
  ["stealth", "날렵한 화살표"],
  ["oval", "원"],
  ["diamond", "마름모"],
];

/** a dash pattern in px for a line `lw` px wide ([] = solid) */
export function dashArray(dash: LineDash | undefined, lw: number): number[] {
  return (DASH[dash ?? "solid"] ?? []).map((n) => n * Math.max(1, lw));
}

// ── reading ──

const kidsOf = (el: Element | null | undefined, local?: string): Element[] =>
  el ? Array.from(el.children).filter((c) => !local || c.localName === local) : [];
const kidOf = (el: Element | null | undefined, local: string) => kidsOf(el, local)[0] ?? null;
const num = (el: Element | null | undefined, name: string, dflt: number) => {
  const v = Number(el?.getAttribute(name) ?? "");
  return el?.hasAttribute(name) && Number.isFinite(v) ? v : dflt;
};

/** dash and arrow ends of an a:ln (any prstDash other programs write is kept as it is) */
export function readLineStyle(ln: Element | null): { dash: LineDash; head: ArrowEnd; tail: ArrowEnd } {
  const d = kidOf(ln, "prstDash")?.getAttribute("val") ?? "";
  // a custom dash (a:custDash) shows as a plain dash
  const dash = (Object.prototype.hasOwnProperty.call(DASH, d) ? d : kidOf(ln, "custDash") ? "dash" : "solid") as LineDash;
  const end = (local: string): ArrowEnd => {
    const t = kidOf(ln, local)?.getAttribute("type") ?? "none";
    return ARROWS.includes(t as ArrowEnd) ? (t as ArrowEnd) : "none";
  };
  return { dash, head: end("headEnd"), tail: end("tailEnd") };
}

/** the outer shadow in spPr's effect list, or null; `colorOf` resolves the color element's parent */
export function readShadow(spPr: Element | null, colorOf: (el: Element) => string | undefined): Shadow | null {
  const sh = kidOf(kidOf(spPr, "effectLst"), "outerShdw");
  if (!sh) return null;
  return {
    color: colorOf(sh) ?? "rgba(0, 0, 0, 0.40)",
    blur: num(sh, "blurRad", 0),
    dist: num(sh, "dist", 0),
    dir: num(sh, "dir", 0) / 60000,
  };
}

/** "#rrggbb" or "rgba(r, g, b, a)" → hex and alpha (0..1) */
export function splitColor(c: string | null | undefined): { hex: string; alpha: number } | null {
  if (!c) return null;
  const m = /^#([0-9a-f]{6})/i.exec(c);
  if (m) return { hex: `#${m[1].toLowerCase()}`, alpha: 1 };
  const r = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)/i.exec(c);
  if (!r) return null;
  const h = (n: string) => Math.max(0, Math.min(255, Number(n))).toString(16).padStart(2, "0");
  return { hex: `#${h(r[1])}${h(r[2])}${h(r[3])}`, alpha: r[4] == null ? 1 : Number(r[4]) };
}

/** the shadow's offset in the same units as dist (y down) */
export function shadowOffset(s: Shadow): { dx: number; dy: number } {
  const a = (s.dir * Math.PI) / 180;
  return { dx: Math.cos(a) * s.dist, dy: Math.sin(a) * s.dist };
}

// ── arrow ends ──

/**
 * an arrow end at (x, y) pointing along `angle` (radians, the way the line runs into the tip), for a
 * line `lw` px wide (PowerPoint's medium size: 3 line widths). `filled`: fill it, else stroke it;
 * `back`: how far the line should stop short of the tip so its end hides under the head
 */
export function arrowHead(type: ArrowEnd, x: number, y: number, angle: number, lw: number): { cmds: Cmd[]; filled: boolean; back: number } | null {
  if (type === "none") return null;
  const L = Math.max(3, lw * 3);
  const W = L / 2;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  // local (u back along the line, v across) → canvas
  const at = (u: number, v: number): [number, number] => [x - c * u - s * v, y - s * u + c * v];
  const M = (u: number, v: number): Cmd => ["M", ...at(u, v)];
  const Ln = (u: number, v: number): Cmd => ["L", ...at(u, v)];
  switch (type) {
    case "triangle":
      return { cmds: [M(0, 0), Ln(L, -W), Ln(L, W), ["Z"]], filled: true, back: L * 0.8 };
    case "stealth":
      return { cmds: [M(0, 0), Ln(L, -W), Ln(L * 0.65, 0), Ln(L, W), ["Z"]], filled: true, back: L * 0.6 };
    case "diamond":
      return { cmds: [M(0, 0), Ln(L / 2, -W), Ln(L, 0), Ln(L / 2, W), ["Z"]], filled: true, back: L / 2 };
    case "oval": {
      // a circle as four curves around the point L/2 back
      const r = L / 2;
      const k = 0.5523 * r;
      const C = (a: [number, number], b: [number, number], e: [number, number]): Cmd => ["C", ...at(...a), ...at(...b), ...at(...e)];
      return {
        cmds: [M(0, 0), C([0, k], [r - k, r], [r, r]), C([r + k, r], [L, k], [L, 0]), C([L, -k], [r + k, -r], [r, -r]), C([r - k, -r], [0, -k], [0, 0]), ["Z"]],
        filled: true,
        back: r,
      };
    }
    case "arrow":
      return { cmds: [M(L, -W), Ln(0, 0), Ln(L, W)], filled: false, back: lw / 2 };
  }
}

// ── writing ──

const FILLS = ["noFill", "solidFill", "gradFill", "blipFill", "pattFill", "grpFill"];
const COLORS = ["srgbClr", "schemeClr", "sysClr", "prstClr", "scrgbClr", "hslClr"];
const SPPR_ORDER = [["xfrm"], ["custGeom", "prstGeom"], FILLS, ["ln"], ["effectLst", "effectDag"], ["scene3d"], ["sp3d"], ["extLst"]];
const LN_ORDER = [["noFill", "solidFill", "gradFill", "pattFill"], ["prstDash", "custDash"], ["round", "bevel", "miter"], ["headEnd"], ["tailEnd"], ["extLst"]];
const EFFECT_ORDER = [["blur"], ["fillOverlay"], ["glow"], ["innerShdw"], ["outerShdw"], ["prstShdw"], ["reflection"], ["softEdge"]];

const rank = (order: string[][], local: string) => order.findIndex((g) => g.includes(local));

/** puts `el` among `parent`'s children where the schema wants it */
function insertOrdered(parent: Element, el: Element, order: string[][]) {
  const r = rank(order, el.localName);
  const next = kidsOf(parent).find((c) => rank(order, c.localName) > r);
  parent.insertBefore(el, next ?? null);
}

function aEl(doc: XMLDocument, local: string, attrs: Record<string, string> = {}): Element {
  const pre = doc.documentElement.lookupPrefix(A) ?? "a";
  const e = doc.createElementNS(A, pre ? `${pre}:${local}` : local);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
}

function hexOf(color: string): string {
  const hex = (splitColor(color)?.hex ?? color).replace(/^#/, "").toUpperCase();
  if (!/^[0-9A-F]{6}$/.test(hex)) throw new Error(`색을 알아보지 못했어요: ${color}`);
  return hex;
}

function solidFill(doc: XMLDocument, color: string, alpha?: number): Element {
  const f = aEl(doc, "solidFill");
  const c = aEl(doc, "srgbClr", { val: hexOf(color) });
  if (alpha != null && alpha < 1) c.appendChild(aEl(doc, "alpha", { val: String(Math.round(Math.max(0, alpha) * 100000)) }));
  f.appendChild(c);
  return f;
}

function removeKids(parent: Element, locals: string[]) {
  for (const k of kidsOf(parent)) if (locals.includes(k.localName)) parent.removeChild(k);
}

/** a shape's spPr (made, after its nv… part, when missing) */
export function spPrOf(doc: XMLDocument, el: Element): Element {
  const has = kidOf(el, "spPr");
  if (has) return has;
  if (el.localName === "grpSp" || el.localName === "graphicFrame") throw new Error("이 요소는 선·채우기를 바꿀 수 없어요");
  const P = el.namespaceURI ?? "";
  const pre = el.prefix;
  const pr = doc.createElementNS(P, pre ? `${pre}:spPr` : "spPr");
  const nv = kidsOf(el).find((k) => k.localName.startsWith("nv"));
  el.insertBefore(pr, nv ? nv.nextSibling : el.firstChild);
  return pr;
}

export interface LinePatch {
  /** "#rrggbb" (turns the line on) */
  color?: string;
  /** EMU */
  width?: number;
  dash?: LineDash;
  head?: ArrowEnd;
  tail?: ArrowEnd;
  /** true: no line (a:ln/a:noFill) */
  none?: boolean;
}

/** changes a:ln inside one spPr */
export function writeLine(doc: XMLDocument, spPr: Element, patch: LinePatch) {
  let ln = kidOf(spPr, "ln");
  if (!ln) insertOrdered(spPr, (ln = aEl(doc, "ln")), SPPR_ORDER);
  if (patch.none) {
    removeKids(ln, LN_ORDER[0]);
    insertOrdered(ln, aEl(doc, "noFill"), LN_ORDER);
  } else if (patch.color) {
    removeKids(ln, LN_ORDER[0]);
    insertOrdered(ln, solidFill(doc, patch.color), LN_ORDER);
  }
  if (patch.width != null) ln.setAttribute("w", String(Math.max(0, Math.round(patch.width))));
  if (patch.dash) {
    removeKids(ln, ["prstDash", "custDash"]);
    insertOrdered(ln, aEl(doc, "prstDash", { val: patch.dash }), LN_ORDER);
  }
  for (const [key, local] of [
    ["head", "headEnd"],
    ["tail", "tailEnd"],
  ] as const) {
    const t = patch[key];
    if (!t) continue;
    removeKids(ln, [local]);
    if (t !== "none") insertOrdered(ln, aEl(doc, local, { type: t }), LN_ORDER);
  }
}

export interface FillPatch {
  /** "#rrggbb" (turns the fill on, keeping its transparency) */
  color?: string;
  /** 0 (clear) … 1 (solid) */
  alpha?: number;
  /** true: no fill (a:noFill) */
  none?: boolean;
}

/** changes the fill of one spPr; `current` is the color the shape shows now (for transparency on an inherited fill) */
export function writeFill(doc: XMLDocument, spPr: Element, patch: FillPatch, current?: string | null) {
  if (patch.none) {
    removeKids(spPr, FILLS);
    insertOrdered(spPr, aEl(doc, "noFill"), SPPR_ORDER);
    return;
  }
  const solid = kidOf(spPr, "solidFill");
  const clr = kidsOf(solid).find((k) => COLORS.includes(k.localName));
  const oldAlpha = clr ? num(kidOf(clr, "alpha"), "val", 100000) / 100000 : splitColor(current)?.alpha ?? 1;
  if (patch.color || !clr) {
    // a new solid fill: the picked color, or (only transparency changed) the one it shows now
    const color = patch.color ?? splitColor(current)?.hex ?? "#ffffff";
    removeKids(spPr, FILLS);
    insertOrdered(spPr, solidFill(doc, color, patch.alpha ?? oldAlpha), SPPR_ORDER);
    return;
  }
  if (patch.alpha != null) {
    removeKids(clr, ["alpha"]);
    if (patch.alpha < 1) clr.appendChild(aEl(doc, "alpha", { val: String(Math.round(Math.max(0, patch.alpha) * 100000)) }));
  }
}

/** a soft shadow down-right (PowerPoint's "Offset: Bottom Right") */
export const DEFAULT_SHADOW = { blurRad: 50800, dist: 38100, dir: 2700000, alpha: 40000 };

/** turns the outer shadow on or off; off leaves an empty a:effectLst so a theme's shadow stays off too */
export function writeShadow(doc: XMLDocument, spPr: Element, on: boolean) {
  let fx = kidOf(spPr, "effectLst");
  if (!fx) {
    removeKids(spPr, ["effectDag"]);
    insertOrdered(spPr, (fx = aEl(doc, "effectLst")), SPPR_ORDER);
  }
  removeKids(fx, ["outerShdw"]);
  if (!on) return;
  const sh = aEl(doc, "outerShdw", {
    blurRad: String(DEFAULT_SHADOW.blurRad),
    dist: String(DEFAULT_SHADOW.dist),
    dir: String(DEFAULT_SHADOW.dir),
    algn: "tl",
    rotWithShape: "0",
  });
  const c = aEl(doc, "srgbClr", { val: "000000" });
  c.appendChild(aEl(doc, "alpha", { val: String(DEFAULT_SHADOW.alpha) }));
  sh.appendChild(c);
  insertOrdered(fx, sh, EFFECT_ORDER);
}

// ── on the deck (each call: one undo step over every id) ──

function eachShape(deck: Deck, index: number, ids: number[], fn: (doc: XMLDocument, spPr: Element, id: number) => void) {
  deck.batch(() => {
    for (const id of ids) deck._editShape(index, id, (doc, el) => fn(doc, spPrOf(doc, el), id));
  });
}

export function setLineStyle(deck: Deck, index: number, ids: number[], patch: LinePatch) {
  eachShape(deck, index, ids, (doc, pr) => writeLine(doc, pr, patch));
}

export function setFillStyle(deck: Deck, index: number, ids: number[], patch: FillPatch) {
  const shapes = deck.slides()[index]?.shapes ?? [];
  eachShape(deck, index, ids, (doc, pr, id) => writeFill(doc, pr, patch, shapes.find((s) => s.id === id)?.fill));
}

export function setShadow(deck: Deck, index: number, ids: number[], on: boolean) {
  eachShape(deck, index, ids, (doc, pr) => writeShadow(doc, pr, on));
}
