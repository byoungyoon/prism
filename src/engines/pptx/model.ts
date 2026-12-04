// The PPTX canvas's document model: a .pptx package kept as its own parts (XML as text, media as
// bytes), read into plain slides and shapes for the canvas, and edited by patching only the XML a
// change touches. Everything the canvas doesn't understand (layouts, notes, animations, charts,
// custom XML…) stays byte-for-byte, so opening and saving again loses as little as possible.
//
// Units: EMU (914400 per inch). 1 CSS px = 9525 EMU, 1 pt = 12700 EMU.
// Shape ids are the pptx's own `p:cNvPr/@id` (unique within a slide): the same ids an agent's
// engine call (deckcraft `inspect_slide`, `set_text {id}`…) points at.
import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from "fflate";
import { readTransition, type Transition } from "./slideStyle.ts";
import { presetLabel } from "./presetShapes.ts";
import { autoNumLabel } from "./textFormat.ts";
import { readLineStyle, readShadow, type ArrowEnd, type LineDash, type Shadow } from "./shapeStyle.ts";
import { readTable, type TableInfo } from "./tableEdit.ts";

export const EMU_PX = 9525;
export const EMU_PT = 12700;

const NS = {
  p: "http://schemas.openxmlformats.org/presentationml/2006/main",
  a: "http://schemas.openxmlformats.org/drawingml/2006/main",
  r: "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
  rel: "http://schemas.openxmlformats.org/package/2006/relationships",
  ct: "http://schemas.openxmlformats.org/package/2006/content-types",
};
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/";
const SLIDE_CT = "application/vnd.openxmlformats-officedocument.presentationml.slide+xml";
const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

/** fonts tried after the deck's own: Korean reads right even when the deck's font isn't here */
export const FALLBACK_FONTS = `"Pretendard Variable", Pretendard, "Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", sans-serif`;

export type Kind = "text" | "shape" | "pic" | "line" | "group" | "table" | "chart" | "other";

export interface Run {
  text: string;
  /** pt */
  size: number;
  color: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  /** a:rPr strike (textFormat.ts) */
  strike?: boolean;
  font: string;
}

export interface Para {
  runs: Run[];
  align: "l" | "ctr" | "r" | "just";
  level: number;
  bullet: string | null;
  /** the bullet is a number (a:buAutoNum) */
  numbered?: boolean;
  /** a:lnSpc as a multiple of single spacing (1 = single) */
  lineSpacing?: number;
  /** a:lnSpc in points (spcPts), when given that way */
  lineSpacingPt?: number;
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Shape extends Box {
  id: number;
  name: string;
  kind: Kind;
  /** preset geometry ("rect", "ellipse", "roundRect"…); "" for none */
  geom: string;
  /** the preset's adjust values from a:avLst ("adj", "adj1"…); undefined: the defaults */
  adj?: Record<string, number>;
  /** degrees */
  rot: number;
  flipH: boolean;
  flipV: boolean;
  fill: string | null;
  /** dash / arrow ends: shapeStyle.ts (left out: solid, no arrows) */
  line: { color: string; width: number; dash?: LineDash; head?: ArrowEnd; tail?: ArrowEnd } | null;
  /** the outer shadow (a:effectLst/a:outerShdw), shapeStyle.ts */
  shadow?: Shadow | null;
  /** the shape's a:effectLst as XML (shadow etc.), or null when it has none */
  effects: string | null;
  /** the first run's own latin typeface as written (e.g. "맑은 고딕", "+mn-lt"), or null */
  fontFace: string | null;
  paras: Para[];
  anchor: "t" | "ctr" | "b";
  /** l, t, r, b insets (EMU) */
  inset: [number, number, number, number];
  vertical: boolean;
  /** an object URL for a picture (null when it can't be shown, e.g. EMF) */
  image: string | null;
  /** placeholder type ("title", "body"…) */
  placeholder: string | null;
  /** a group's members, already in slide coordinates */
  children: Shape[];
  table: string[][] | null;
  /** a table's grid, cell looks and merges (tableEdit.ts) */
  tableInfo?: TableInfo;
  /** the text as plain lines */
  text: string;
  /** can carry text (sp) */
  textable: boolean;
}

export interface Slide {
  index: number;
  path: string;
  width: number;
  height: number;
  background: string;
  backgroundImage: string | null;
  shapes: Shape[];
  hidden: boolean;
  /** its transition (slideStyle.ts), null: none */
  transition: Transition | null;
}

type Part = string | Uint8Array;
/** shapes on the board clipboard (⌘C): their XML and the links they use */
export interface ShapeClip {
  from: string;
  xml: string[];
  rels: Record<string, { type: string; target: string; external: boolean }>;
}
type Rels = Map<string, { type: string; target: string; external: boolean }>;
type Rec = Element;

// ── small XML helpers ─────────────────────────────

const kids = (el: Element | null | undefined, local?: string): Element[] =>
  el ? Array.from(el.children).filter((c) => !local || c.localName === local) : [];
const kid = (el: Element | null | undefined, local: string): Element | null => kids(el, local)[0] ?? null;
const path = (el: Element | null | undefined, ...locals: string[]): Element | null => {
  let cur: Element | null | undefined = el;
  for (const l of locals) cur = kid(cur, l);
  return cur ?? null;
};
const numAttr = (el: Element | null | undefined, name: string): number | undefined => {
  const v = el?.getAttribute(name);
  if (v == null || v === "") return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
};
const dirOf = (p: string) => p.slice(0, p.lastIndexOf("/") + 1);
const fileOf = (p: string) => p.slice(p.lastIndexOf("/") + 1);
const relsPathOf = (p: string) => `${dirOf(p)}_rels/${fileOf(p)}.rels`;

/** "../media/a.png" against "ppt/slides/slide1.xml" → "ppt/media/a.png" */
export function resolvePart(from: string, target: string): string {
  if (target.startsWith("/")) return target.slice(1);
  const out = dirOf(from).split("/").filter(Boolean);
  for (const seg of target.split("/")) {
    if (seg === "..") out.pop();
    else if (seg && seg !== ".") out.push(seg);
  }
  return out.join("/");
}

/** "ppt/media/a.png" relative to "ppt/slides/slide1.xml" → "../media/a.png" */
function relativePart(from: string, to: string): string {
  const a = dirOf(from).split("/").filter(Boolean);
  const b = to.split("/");
  let i = 0;
  while (i < a.length && i < b.length - 1 && a[i] === b[i]) i++;
  return [...a.slice(i).map(() => ".."), ...b.slice(i)].join("/");
}

const MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  bmp: "image/bmp",
  svg: "image/svg+xml",
  webp: "image/webp",
  tif: "image/tiff",
  tiff: "image/tiff",
};

// ── colors ─────────────────────────────

const hex2 = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");
function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h / 6, s, l];
}
function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s === 0) return [l * 255, l * 255, l * 255];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const f = (t: number) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return [f(h + 1 / 3) * 255, f(h) * 255, f(h - 1 / 3) * 255];
}

/** a color with its DrawingML modifiers (lumMod, lumOff, tint, shade, alpha) applied → "#rrggbb" or rgba() */
function applyMods(hex: string, el: Element): string {
  let r = parseInt(hex.slice(0, 2), 16);
  let g = parseInt(hex.slice(2, 4), 16);
  let b = parseInt(hex.slice(4, 6), 16);
  let alpha = 1;
  for (const m of kids(el)) {
    const v = (numAttr(m, "val") ?? 100000) / 100000;
    if (m.localName === "lumMod" || m.localName === "lumOff") {
      const [h, s, l] = rgbToHsl(r, g, b);
      const nl = m.localName === "lumMod" ? l * v : l + v;
      [r, g, b] = hslToRgb(h, s, Math.max(0, Math.min(1, nl)));
    } else if (m.localName === "tint") {
      r = r + (255 - r) * (1 - v);
      g = g + (255 - g) * (1 - v);
      b = b + (255 - b) * (1 - v);
    } else if (m.localName === "shade") {
      r *= v;
      g *= v;
      b *= v;
    } else if (m.localName === "alpha") {
      alpha = v;
    }
  }
  const out = `#${hex2(r)}${hex2(g)}${hex2(b)}`;
  return alpha < 1 ? `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${alpha.toFixed(2)})` : out;
}

// ── the deck ─────────────────────────────

interface Theme {
  colors: Map<string, string>;
  major: string;
  minor: string;
  majorEa: string;
  minorEa: string;
}

interface Snapshot {
  parts: Map<string, Part>;
  order: string[];
}

export class Deck {
  /** every part of the package; XML parts as text */
  private parts = new Map<string, Part>();
  /** the zip's own order (kept on save) */
  private order: string[] = [];
  private docs = new Map<string, { src: string; doc: XMLDocument }>();
  private urls = new Map<string, string>();
  private slideCache = new Map<string, { src: string; slide: Slide }>();
  private undoStack: Snapshot[] = [];
  private redoStack: Snapshot[] = [];
  /** bumps on every change (the canvas re-reads slides when it moves) */
  version = 0;
  width = 12192000;
  height = 6858000;

  static open(bytes: Uint8Array): Deck {
    const d = new Deck();
    let files: Record<string, Uint8Array>;
    try {
      files = unzipSync(bytes);
    } catch {
      throw new Error("pptx 파일을 열 수 없어요 (zip 형식이 아니에요)");
    }
    for (const [name, data] of Object.entries(files)) {
      if (name.endsWith("/")) continue;
      d.order.push(name);
      d.parts.set(name, /\.(xml|rels)$/i.test(name) ? strFromU8(data) : data);
    }
    if (!d.parts.has("ppt/presentation.xml")) throw new Error("pptx 파일이 아니에요 (발표 자료 본문이 없어요)");
    const size = path(d.xml("ppt/presentation.xml").documentElement, "sldSz");
    d.width = numAttr(size, "cx") ?? d.width;
    d.height = numAttr(size, "cy") ?? d.height;
    return d;
  }

  /** the package as .pptx bytes; untouched parts go back exactly as they came */
  save(): Uint8Array {
    const z: Zippable = {};
    const names = [...this.order.filter((n) => this.parts.has(n))];
    for (const n of this.parts.keys()) if (!names.includes(n)) names.push(n);
    // [Content_Types].xml first, as Office writes it
    names.sort((a, b) => (a === "[Content_Types].xml" ? -1 : b === "[Content_Types].xml" ? 1 : 0));
    for (const n of names) {
      const v = this.parts.get(n)!;
      z[n] = typeof v === "string" ? [strToU8(v), { level: 6 }] : [v, { level: /\.(png|jpe?g|gif|mp4|m4a|mp3|zip)$/i.test(n) ? 0 : 6 }];
    }
    return zipSync(z);
  }

  /** frees the picture URLs */
  dispose() {
    for (const u of this.urls.values()) URL.revokeObjectURL(u);
    this.urls.clear();
  }

  // ── parts ──

  private xml(p: string): XMLDocument {
    const src = this.parts.get(p);
    if (typeof src !== "string") throw new Error(`없는 부분: ${p}`);
    const hit = this.docs.get(p);
    if (hit && hit.src === src) return hit.doc;
    const doc = new DOMParser().parseFromString(src, "application/xml");
    if (doc.getElementsByTagName("parsererror").length) throw new Error(`XML을 읽지 못했어요: ${p}`);
    this.docs.set(p, { src, doc });
    return doc;
  }

  /** writes a changed XML document back to its part */
  private put(p: string, doc: XMLDocument) {
    let s = new XMLSerializer().serializeToString(doc);
    if (!s.startsWith("<?xml")) s = XML_HEAD + s;
    this.parts.set(p, s);
    this.docs.set(p, { src: s, doc });
  }

  private rels(p: string): Rels {
    const out: Rels = new Map();
    const rp = relsPathOf(p);
    if (!this.parts.has(rp)) return out;
    for (const r of kids(this.xml(rp).documentElement, "Relationship")) {
      const external = r.getAttribute("TargetMode") === "External";
      const t = r.getAttribute("Target") ?? "";
      out.set(r.getAttribute("Id") ?? "", { type: r.getAttribute("Type") ?? "", target: external ? t : resolvePart(p, t), external });
    }
    return out;
  }

  private relOfType(p: string, type: string): string | undefined {
    for (const r of this.rels(p).values()) if (r.type === REL + type) return r.target;
    return undefined;
  }

  private mediaUrl(p: string): string | null {
    const ext = p.split(".").pop()?.toLowerCase() ?? "";
    const mime = MIME[ext];
    const data = this.parts.get(p);
    if (!mime || !(data instanceof Uint8Array)) return null;
    let u = this.urls.get(p);
    if (!u) {
      u = URL.createObjectURL(new Blob([data as BlobPart], { type: mime }));
      this.urls.set(p, u);
    }
    return u;
  }

  /** slide part paths in show order */
  slidePaths(): string[] {
    const pres = this.xml("ppt/presentation.xml").documentElement;
    const rels = this.rels("ppt/presentation.xml");
    return kids(kid(pres, "sldIdLst"), "sldId")
      .map((s) => rels.get(s.getAttributeNS(NS.r, "id") ?? "")?.target)
      .filter((t): t is string => !!t && this.parts.has(t));
  }

  // ── reading ──

  private theme(master: string): Theme {
    const t: Theme = { colors: new Map(), major: "", minor: "", majorEa: "", minorEa: "" };
    const tp = this.relOfType(master, "theme");
    if (!tp || !this.parts.has(tp)) return t;
    const el = path(this.xml(tp).documentElement, "themeElements");
    for (const c of kids(kid(el, "clrScheme"))) {
      const v = kid(c, "srgbClr")?.getAttribute("val") ?? kid(c, "sysClr")?.getAttribute("lastClr");
      if (v) t.colors.set(c.localName, v);
    }
    const fonts = kid(el, "fontScheme");
    t.major = path(fonts, "majorFont", "latin")?.getAttribute("typeface") ?? "";
    t.minor = path(fonts, "minorFont", "latin")?.getAttribute("typeface") ?? "";
    t.majorEa = path(fonts, "majorFont", "ea")?.getAttribute("typeface") ?? "";
    t.minorEa = path(fonts, "minorFont", "ea")?.getAttribute("typeface") ?? "";
    const map = kid(this.xml(master).documentElement, "clrMap");
    for (const k of ["bg1", "tx1", "bg2", "tx2"]) {
      const to = map?.getAttribute(k);
      if (to && t.colors.has(to)) t.colors.set(k, t.colors.get(to)!);
    }
    return t;
  }

  /** the color inside a fill-ish element (solidFill, a run's color…); undefined: none given */
  private color(el: Element | null, th: Theme, ph?: string): string | undefined {
    if (!el) return undefined;
    const c = kids(el).find((k) => ["srgbClr", "schemeClr", "sysClr", "prstClr", "scrgbClr", "hslClr"].includes(k.localName));
    if (!c) return undefined;
    let hex = "000000";
    if (c.localName === "srgbClr") hex = c.getAttribute("val") ?? hex;
    else if (c.localName === "sysClr") hex = c.getAttribute("lastClr") ?? hex;
    else if (c.localName === "schemeClr") {
      let v = c.getAttribute("val") ?? "tx1";
      if (v === "phClr") v = ph ?? "tx1";
      hex = th.colors.get(v) ?? th.colors.get({ bg1: "lt1", tx1: "dk1", bg2: "lt2", tx2: "dk2" }[v] ?? "") ?? "000000";
    } else if (c.localName === "prstClr") {
      const named: Record<string, string> = { black: "000000", white: "FFFFFF", red: "FF0000", blue: "0000FF", green: "008000", yellow: "FFFF00", gray: "808080" };
      hex = named[c.getAttribute("val") ?? ""] ?? hex;
    }
    return applyMods(hex, c);
  }

  /** a spPr/bgPr-style fill: undefined (none said), null (no fill), or a color */
  private fillOf(pr: Element | null, th: Theme): string | null | undefined {
    if (!pr) return undefined;
    if (kid(pr, "noFill")) return null;
    const solid = kid(pr, "solidFill");
    if (solid) return this.color(solid, th);
    const grad = kid(pr, "gradFill");
    if (grad) return this.color(path(grad, "gsLst", "gs"), th);
    return undefined;
  }

  /** the placeholder this slide/layout shape stands for, in the layout and then the master */
  private phChain(ph: Element | null, layout?: string, master?: string): Element[] {
    if (!ph) return [];
    const type = ph.getAttribute("type") ?? "obj";
    const idx = ph.getAttribute("idx");
    const out: Element[] = [];
    const find = (part: string | undefined, byType: (t: string) => boolean) => {
      if (!part || !this.parts.has(part)) return null;
      const all = Array.from(this.xml(part).getElementsByTagNameNS(NS.p, "ph"));
      const hit = (idx != null && all.find((p) => p.getAttribute("idx") === idx)) || all.find((p) => byType(p.getAttribute("type") ?? "obj"));
      return hit ? hit.parentElement!.parentElement!.parentElement : null;
    };
    const same = (t: string) => t === type || (type === "obj" && t === "body");
    const l = find(layout, same);
    if (l) out.push(l);
    const masterType = type === "ctrTitle" ? "title" : ["subTitle", "obj", "body"].includes(type) ? "body" : type;
    const m = find(master, (t) => t === masterType);
    if (m) out.push(m);
    return out;
  }

  slides(): Slide[] {
    return this.slidePaths().map((p, i) => {
      const src = this.parts.get(p) as string;
      const hit = this.slideCache.get(p);
      if (hit && hit.src === src) return { ...hit.slide, index: i };
      const slide = this.readSlide(p, i);
      this.slideCache.set(p, { src, slide });
      return slide;
    });
  }

  private readSlide(p: string, index: number): Slide {
    const layout = this.relOfType(p, "slideLayout");
    const master = layout ? this.relOfType(layout, "slideMaster") : undefined;
    const th = master ? this.theme(master) : this.theme(p);
    const root = this.xml(p).documentElement;
    let background = "#FFFFFF";
    let backgroundImage: string | null = null;
    for (const part of [p, layout, master]) {
      if (!part || !this.parts.has(part)) continue;
      const bg = path(this.xml(part).documentElement, "cSld", "bg");
      if (!bg) continue;
      const pr = kid(bg, "bgPr");
      const ref = kid(bg, "bgRef");
      const f = pr ? this.fillOf(pr, th) : ref ? this.color(ref, th) : undefined;
      const blip = pr ? path(pr, "blipFill", "blip") : null;
      if (blip) {
        const rid = blip.getAttributeNS(NS.r, "embed") ?? "";
        const t = this.rels(part).get(rid);
        if (t) backgroundImage = this.mediaUrl(t.target);
      }
      if (f) background = f;
      if (f || blip) break;
    }
    const ctx: Ctx = { part: p, layout, master, th, deck: this };
    const tree = path(root, "cSld", "spTree");
    const shapes = kids(tree)
      .map((el) => readShape(el, ctx, identity))
      .filter((s): s is Shape => !!s);
    return { index, path: p, width: this.width, height: this.height, background, backgroundImage, shapes, hidden: root.getAttribute("show") === "0", transition: readTransition(root) };
  }

  // used by readShape
  /** @internal */ _color = (el: Element | null, th: Theme, ph?: string) => this.color(el, th, ph);
  /** @internal */ _fill = (pr: Element | null, th: Theme) => this.fillOf(pr, th);
  /** @internal */ _ph = (ph: Element | null, layout?: string, master?: string) => this.phChain(ph, layout, master);
  /** @internal */ _rels = (p: string) => this.rels(p);
  /** @internal */ _media = (p: string) => this.mediaUrl(p);
  /** @internal */ _xml = (p: string) => this.xml(p);
  /** @internal shapeStyle.ts: changes one top-level shape's XML as one undo step */
  _editShape(index: number, id: number, fn: (doc: XMLDocument, el: Element) => void) {
    this.edit(() => {
      const { p, doc, el } = this.shapeEl(index, id);
      fn(doc, el);
      this.put(p, doc);
    });
  }
  /** @internal slideStyle.ts: changes one slide's XML as one undo step */
  _editSlide(index: number, fn: (doc: XMLDocument) => void) {
    this.edit(() => {
      const { p, doc } = this.slideDoc(index);
      fn(doc);
      this.put(p, doc);
    });
  }

  // ── editing ──

  get canUndo() {
    return this.undoStack.length > 0;
  }
  get canRedo() {
    return this.redoStack.length > 0;
  }

  private snap(): Snapshot {
    return { parts: new Map(this.parts), order: [...this.order] };
  }

  /** runs one edit as one undo step */
  private edit<T>(fn: () => T): T {
    const before = this.snap();
    try {
      const out = fn();
      this.undoStack.push(before);
      if (this.undoStack.length > 100) this.undoStack.shift();
      this.redoStack = [];
      this.version++;
      return out;
    } catch (e) {
      this.parts = before.parts;
      this.order = before.order;
      throw e;
    }
  }

  undo() {
    const s = this.undoStack.pop();
    if (!s) return;
    this.redoStack.push(this.snap());
    this.parts = s.parts;
    this.order = s.order;
    this.version++;
  }

  redo() {
    const s = this.redoStack.pop();
    if (!s) return;
    this.undoStack.push(this.snap());
    this.parts = s.parts;
    this.order = s.order;
    this.version++;
  }

  /** several edits as one undo step */
  batch(fn: () => void) {
    this.edit(() => {
      const keep = this.edit;
      this.edit = ((f: () => unknown) => f()) as typeof this.edit;
      try {
        fn();
      } finally {
        this.edit = keep;
      }
    });
  }

  private slideDoc(index: number): { p: string; doc: XMLDocument; tree: Element } {
    const p = this.slidePaths()[index];
    if (!p) throw new Error(`슬라이드 ${index + 1}이(가) 없어요`);
    const doc = this.xml(p);
    const tree = path(doc.documentElement, "cSld", "spTree");
    if (!tree) throw new Error("슬라이드 구조가 이상해요");
    return { p, doc, tree };
  }

  private shapeEl(index: number, id: number) {
    const s = this.slideDoc(index);
    const el = kids(s.tree).find((e) => idOf(e) === id);
    if (!el) throw new Error(`요소 ${id}을(를) 찾지 못했어요`);
    return { ...s, el };
  }

  /** moves/resizes a top-level shape (slide coordinates, EMU) */
  setBox(index: number, id: number, box: Box) {
    this.edit(() => {
      const { p, doc, el } = this.shapeEl(index, id);
      const xf = ensureXfrm(doc, el);
      const r = (n: number) => String(Math.round(n));
      let off = kid(xf, "off");
      let ext = kid(xf, "ext");
      if (!off) xf.insertBefore((off = doc.createElementNS(NS.a, "a:off")), xf.firstChild);
      if (!ext) xf.insertBefore((ext = doc.createElementNS(NS.a, "a:ext")), off.nextSibling);
      off.setAttribute("x", r(box.x));
      off.setAttribute("y", r(box.y));
      ext.setAttribute("cx", r(Math.max(1, box.w)));
      ext.setAttribute("cy", r(Math.max(1, box.h)));
      // a group keeps chOff/chExt: its members scale with it
      if (el.localName === "grpSp" && !kid(xf, "chOff")) {
        const co = doc.createElementNS(NS.a, "a:chOff");
        co.setAttribute("x", r(box.x));
        co.setAttribute("y", r(box.y));
        const ce = doc.createElementNS(NS.a, "a:chExt");
        ce.setAttribute("cx", r(box.w));
        ce.setAttribute("cy", r(box.h));
        xf.append(co, ce);
      }
      this.put(p, doc);
    });
  }

  setRotation(index: number, id: number, deg: number) {
    this.edit(() => {
      const { p, doc, el } = this.shapeEl(index, id);
      const xf = ensureXfrm(doc, el, this.slides()[index]?.shapes.find((s) => s.id === id));
      const v = Math.round((((deg % 360) + 360) % 360) * 60000);
      if (v) xf.setAttribute("rot", String(v));
      else xf.removeAttribute("rot");
      this.put(p, doc);
    });
  }

  /** sets flipH / flipV on a top-level shape (left out: kept) */
  setFlip(index: number, id: number, flip: { flipH?: boolean; flipV?: boolean }) {
    this.edit(() => {
      const { p, doc, el } = this.shapeEl(index, id);
      const xf = ensureXfrm(doc, el, this.slides()[index]?.shapes.find((s) => s.id === id));
      for (const k of ["flipH", "flipV"] as const) {
        if (flip[k] == null) continue;
        if (flip[k]) xf.setAttribute(k, "1");
        else xf.removeAttribute(k);
      }
      this.put(p, doc);
    });
  }

  setName(index: number, id: number, name: string) {
    this.edit(() => {
      const { p, doc, el } = this.shapeEl(index, id);
      cNvPrOf(el)?.setAttribute("name", name);
      this.put(p, doc);
    });
  }

  /** replaces a shape's text (one paragraph per line), keeping the first run's look */
  setText(index: number, id: number, text: string) {
    this.edit(() => {
      const { p, doc, el } = this.shapeEl(index, id);
      if (el.localName !== "sp") throw new Error("이 요소에는 글자를 넣을 수 없어요");
      let body = kid(el, "txBody");
      if (!body) {
        body = doc.createElementNS(NS.p, "p:txBody");
        body.append(doc.createElementNS(NS.a, "a:bodyPr"), doc.createElementNS(NS.a, "a:lstStyle"));
        el.appendChild(body);
      }
      const ps = kids(body, "p");
      const first = ps[0];
      const pPr = kid(first, "pPr");
      const r0 = first ? kids(first, "r")[0] : undefined;
      const rPr = kid(r0, "rPr") ?? kid(first, "endParaRPr");
      for (const x of ps) x.remove();
      for (const line of text.split("\n")) {
        const para = doc.createElementNS(NS.a, "a:p");
        if (pPr) para.appendChild(pPr.cloneNode(true));
        if (line) {
          const run = doc.createElementNS(NS.a, "a:r");
          const rp = rPr ? (cloneAs(doc, rPr, "a:rPr") as Element) : doc.createElementNS(NS.a, "a:rPr");
          if (!rp.getAttribute("lang")) rp.setAttribute("lang", /[가-힣]/.test(line) ? "ko-KR" : "en-US");
          const t = doc.createElementNS(NS.a, "a:t");
          t.textContent = line;
          run.append(rp, t);
          para.appendChild(run);
        } else if (rPr) {
          para.appendChild(cloneAs(doc, rPr, "a:endParaRPr"));
        }
        body.appendChild(para);
      }
      this.put(p, doc);
    });
  }

  /** null: no fill */
  setFill(index: number, id: number, color: string | null) {
    this.edit(() => {
      const { p, doc, el } = this.shapeEl(index, id);
      const pr = kid(el, "spPr") ?? kid(el, "grpSpPr");
      if (!pr) throw new Error("이 요소는 채우기를 바꿀 수 없어요");
      for (const k of kids(pr)) if (["noFill", "solidFill", "gradFill", "blipFill", "pattFill", "grpFill"].includes(k.localName)) k.remove();
      const f = color == null ? doc.createElementNS(NS.a, "a:noFill") : solid(doc, color);
      const after = kids(pr).filter((k) => ["xfrm", "custGeom", "prstGeom"].includes(k.localName)).pop();
      pr.insertBefore(f, after ? after.nextSibling : pr.firstChild);
      this.put(p, doc);
    });
  }

  /** a shape's line; null: no line. Width in EMU. */
  setLine(index: number, id: number, line: { color: string; width: number } | null) {
    this.edit(() => {
      const { p, doc, el } = this.shapeEl(index, id);
      const pr = kid(el, "spPr");
      if (!pr) throw new Error("이 요소는 선을 바꿀 수 없어요");
      kid(pr, "ln")?.remove();
      const ln = doc.createElementNS(NS.a, "a:ln");
      if (line) {
        ln.setAttribute("w", String(Math.round(line.width)));
        ln.appendChild(solid(doc, line.color));
      } else ln.appendChild(doc.createElementNS(NS.a, "a:noFill"));
      placeAfter(pr, ln, ["xfrm", "custGeom", "prstGeom", "noFill", "solidFill", "gradFill", "blipFill", "pattFill", "grpFill"]);
      this.put(p, doc);
    });
  }

  /** a shape's effects (shadow etc.) from effectLst XML, as read by Shape.effects; null: none */
  setEffects(index: number, id: number, xml: string | null) {
    this.edit(() => {
      const { p, doc, el } = this.shapeEl(index, id);
      const pr = kid(el, "spPr");
      if (!pr) throw new Error("이 요소는 그림자를 바꿀 수 없어요");
      kid(pr, "effectLst")?.remove();
      if (xml) {
        const parsed = new DOMParser().parseFromString(xml, "application/xml").documentElement;
        const eff = doc.importNode(parsed, true) as Element;
        placeAfter(pr, eff, ["xfrm", "custGeom", "prstGeom", "noFill", "solidFill", "gradFill", "blipFill", "pattFill", "grpFill", "ln"]);
      }
      this.put(p, doc);
    });
  }

  /** the latin typeface of every run (as written, e.g. "맑은 고딕" or "+mn-lt"); null: follow the theme */
  setFontFace(index: number, id: number, face: string | null) {
    this.edit(() => {
      const { p, doc, el } = this.shapeEl(index, id);
      const body = kid(el, "txBody");
      if (!body) return;
      for (const para of kids(body, "p")) {
        const rps = [...kids(para).filter((k) => k.localName === "r" || k.localName === "fld").map((r) => kid(r, "rPr")), kid(para, "endParaRPr")];
        for (const rp of rps) {
          if (!rp) continue;
          let lat = kid(rp, "latin");
          if (!face) {
            lat?.remove();
            continue;
          }
          if (!lat) {
            lat = doc.createElementNS(NS.a, "a:latin");
            // latin comes after the fill, line and effects and before ea/cs/sym/links
            const after = kids(rp).filter((k) => ["ln", "noFill", "solidFill", "gradFill", "blipFill", "pattFill", "grpFill", "effectLst", "effectDag", "highlight", "uLnTx", "uLn", "uFillTx", "uFill"].includes(k.localName)).pop();
            rp.insertBefore(lat, after ? after.nextSibling : rp.firstChild);
          }
          lat.setAttribute("typeface", face);
        }
      }
      this.put(p, doc);
    });
  }

  /** text look on every run of a shape */
  setTextStyle(index: number, id: number, style: { size?: number; color?: string; bold?: boolean; italic?: boolean; align?: Para["align"] }) {
    this.edit(() => {
      const { p, doc, el } = this.shapeEl(index, id);
      const body = kid(el, "txBody");
      if (!body) return;
      for (const para of kids(body, "p")) {
        if (style.align) {
          let pPr = kid(para, "pPr");
          if (!pPr) para.insertBefore((pPr = doc.createElementNS(NS.a, "a:pPr")), para.firstChild);
          pPr.setAttribute("algn", style.align);
        }
        const prs: Element[] = [];
        for (const r of kids(para).filter((k) => k.localName === "r" || k.localName === "fld")) {
          let rp = kid(r, "rPr");
          if (!rp) r.insertBefore((rp = doc.createElementNS(NS.a, "a:rPr")), r.firstChild);
          prs.push(rp);
        }
        const end = kid(para, "endParaRPr");
        if (end) prs.push(end);
        for (const rp of prs) {
          if (style.size != null) rp.setAttribute("sz", String(Math.round(style.size * 100)));
          if (style.bold != null) rp.setAttribute("b", style.bold ? "1" : "0");
          if (style.italic != null) rp.setAttribute("i", style.italic ? "1" : "0");
          if (style.color) {
            for (const k of kids(rp)) if (["noFill", "solidFill", "gradFill", "blipFill", "pattFill"].includes(k.localName)) k.remove();
            const ln = kid(rp, "ln");
            rp.insertBefore(solid(doc, style.color), ln ? ln.nextSibling : rp.firstChild);
          }
        }
      }
      this.put(p, doc);
    });
  }

  /** the font of every run of a shape (latin and East Asian, so Hangul changes too) */
  setFont(index: number, id: number, font: string) {
    this.edit(() => {
      const { p, doc, el } = this.shapeEl(index, id);
      const body = kid(el, "txBody");
      if (!body) return;
      const rps: Element[] = [];
      for (const para of kids(body, "p")) {
        for (const r of kids(para).filter((k) => k.localName === "r" || k.localName === "fld")) {
          let rp = kid(r, "rPr");
          if (!rp) r.insertBefore((rp = doc.createElementNS(NS.a, "a:rPr")), r.firstChild);
          rps.push(rp);
        }
        const end = kid(para, "endParaRPr");
        if (end) rps.push(end);
      }
      // schema order inside rPr: latin, ea, cs come after the fill and line, before the links
      const after: Record<string, string[]> = {
        latin: ["ea", "cs", "sym", "hlinkClick", "hlinkMouseOver", "rtl", "extLst"],
        ea: ["cs", "sym", "hlinkClick", "hlinkMouseOver", "rtl", "extLst"],
      };
      for (const rp of rps) {
        for (const tag of ["latin", "ea"]) {
          let f = kid(rp, tag);
          if (!f) {
            f = doc.createElementNS(NS.a, `a:${tag}`);
            const next = kids(rp).find((k) => after[tag].includes(k.localName));
            rp.insertBefore(f, next ?? null);
          }
          f.setAttribute("typeface", font);
        }
      }
      this.put(p, doc);
    });
  }

  /** a new text box, line or preset shape ("rect", "ellipse", "roundRect", "rightArrow"…); returns its id */
  addShape(index: number, kind: string, box: Box, text = ""): number {
    return this.edit(() => {
      const { p, doc, tree } = this.slideDoc(index);
      const id = nextId(tree);
      if (kind === "line") {
        // a straight connector; a negative width/height (dragged up or left) becomes a flip
        const r = (n: number) => Math.round(Math.abs(n));
        const flip = `${box.w < 0 ? ' flipH="1"' : ""}${box.h < 0 ? ' flipV="1"' : ""}`;
        const xml =
          `<p:cxnSp xmlns:p="${NS.p}" xmlns:a="${NS.a}"><p:nvCxnSpPr><p:cNvPr id="${id}" name="선 ${id}"/><p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr>` +
          `<p:spPr><a:xfrm${flip}><a:off x="${Math.round(Math.min(box.x, box.x + box.w))}" y="${Math.round(Math.min(box.y, box.y + box.h))}"/><a:ext cx="${r(box.w)}" cy="${r(box.h)}"/></a:xfrm><a:prstGeom prst="line"><a:avLst/></a:prstGeom>` +
          `<a:ln w="19050"><a:solidFill><a:srgbClr val="2B2520"/></a:solidFill></a:ln></p:spPr></p:cxnSp>`;
        insertShape(tree, doc.importNode(new DOMParser().parseFromString(xml, "application/xml").documentElement, true) as Element);
        this.put(p, doc);
        return id;
      }
      const name = kind === "text" ? `텍스트 상자 ${id}` : `${presetLabel(kind)} ${id}`;
      const r = (n: number) => Math.round(n);
      const fill = kind === "text" ? "<a:noFill/>" : '<a:solidFill><a:schemeClr val="accent1"/></a:solidFill>';
      const textColor = kind === "text" ? "" : '<a:solidFill><a:schemeClr val="lt1"/></a:solidFill>';
      const runs = text
        .split("\n")
        .map((l) => `<a:p>${kind === "text" ? "" : '<a:pPr algn="ctr"/>'}${l ? `<a:r><a:rPr lang="ko-KR" sz="1800">${textColor}</a:rPr><a:t>${esc(l)}</a:t></a:r>` : `<a:endParaRPr lang="ko-KR" sz="1800">${textColor}</a:endParaRPr>`}</a:p>`)
        .join("");
      const xml =
        `<p:sp xmlns:p="${NS.p}" xmlns:a="${NS.a}"><p:nvSpPr><p:cNvPr id="${id}" name="${esc(name)}"/><p:cNvSpPr${kind === "text" ? ' txBox="1"' : ""}/><p:nvPr/></p:nvSpPr>` +
        `<p:spPr><a:xfrm><a:off x="${r(box.x)}" y="${r(box.y)}"/><a:ext cx="${r(Math.max(1, box.w))}" cy="${r(Math.max(1, box.h))}"/></a:xfrm><a:prstGeom prst="${esc(kind === "text" ? "rect" : kind)}"><a:avLst/></a:prstGeom>${fill}</p:spPr>` +
        `<p:txBody><a:bodyPr wrap="square" rtlCol="0" anchor="${kind === "text" ? "t" : "ctr"}"/><a:lstStyle/>${runs}</p:txBody></p:sp>`;
      const el = new DOMParser().parseFromString(xml, "application/xml").documentElement;
      insertShape(tree, doc.importNode(el, true) as Element);
      this.put(p, doc);
      return id;
    });
  }

  /** a preset shape's adjust values (the yellow handle): written as a:gd name="adj" fmla="val N" */
  setAdj(index: number, id: number, adj: Record<string, number>) {
    this.edit(() => {
      const { p, doc, el } = this.shapeEl(index, id);
      const geom = path(kid(el, "spPr"), "prstGeom");
      if (!geom) throw new Error("이 요소는 모양을 조절할 수 없어요");
      let av = kid(geom, "avLst");
      if (!av) geom.insertBefore((av = doc.createElementNS(NS.a, "a:avLst")), geom.firstChild);
      for (const [name, v] of Object.entries(adj)) {
        let gd = kids(av, "gd").find((g) => g.getAttribute("name") === name);
        if (!gd) av.appendChild((gd = doc.createElementNS(NS.a, "a:gd")));
        gd.setAttribute("name", name);
        gd.setAttribute("fmla", `val ${Math.round(v)}`);
      }
      this.put(p, doc);
    });
  }

  /**
   * a new picture (p:pic) from image bytes: the bytes go to ppt/media, the slide links them and
   * [Content_Types] learns the extension. png/jpeg/gif only (others are converted before); returns its id
   */
  addPicture(index: number, bytes: Uint8Array, ext: "png" | "jpeg" | "jpg" | "gif", box: Box, name?: string): number {
    return this.edit(() => {
      const { p, doc, tree } = this.slideDoc(index);
      const e = ext === "jpg" ? "jpeg" : ext;
      // the media part
      let n = 1;
      while ([...this.parts.keys()].some((k) => k.startsWith(`ppt/media/image${n}.`))) n++;
      const media = `ppt/media/image${n}.${e}`;
      this.parts.set(media, bytes);
      if (!this.order.includes(media)) this.order.push(media);
      // content type for the extension
      const ct = this.xml("[Content_Types].xml");
      const has = kids(ct.documentElement, "Default").some((d) => (d.getAttribute("Extension") ?? "").toLowerCase() === e);
      if (!has) {
        const d = ct.createElementNS(NS.ct, "Default");
        d.setAttribute("Extension", e);
        d.setAttribute("ContentType", MIME[e]);
        ct.documentElement.insertBefore(d, kids(ct.documentElement, "Override")[0] ?? null);
        this.put("[Content_Types].xml", ct);
      }
      // the slide's link to it
      const rp = relsPathOf(p);
      if (!this.parts.has(rp)) {
        this.parts.set(rp, `${XML_HEAD}<Relationships xmlns="${NS.rel}"></Relationships>`);
        if (!this.order.includes(rp)) this.order.push(rp);
      }
      const rd = this.xml(rp);
      const used = new Set(kids(rd.documentElement, "Relationship").map((r) => r.getAttribute("Id")));
      let k = 1;
      while (used.has(`rId${k}`)) k++;
      const rid = `rId${k}`;
      const rel = rd.createElementNS(NS.rel, "Relationship");
      rel.setAttribute("Id", rid);
      rel.setAttribute("Type", `${REL}image`);
      rel.setAttribute("Target", relativePart(p, media));
      rd.documentElement.appendChild(rel);
      this.put(rp, rd);
      // the picture itself
      const id = nextId(tree);
      const r = (v: number) => Math.round(v);
      const xml =
        `<p:pic xmlns:p="${NS.p}" xmlns:a="${NS.a}" xmlns:r="${NS.r}"><p:nvPicPr><p:cNvPr id="${id}" name="${esc(name || `그림 ${id}`)}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>` +
        `<p:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>` +
        `<p:spPr><a:xfrm><a:off x="${r(box.x)}" y="${r(box.y)}"/><a:ext cx="${r(Math.max(1, box.w))}" cy="${r(Math.max(1, box.h))}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;
      const el = new DOMParser().parseFromString(xml, "application/xml").documentElement;
      insertShape(tree, doc.importNode(el, true) as Element);
      this.put(p, doc);
      return id;
    });
  }

  deleteShapes(index: number, ids: number[]) {
    this.edit(() => {
      const { p, doc, tree } = this.slideDoc(index);
      for (const e of kids(tree)) if (ids.includes(idOf(e) ?? -1)) e.remove();
      this.put(p, doc);
    });
  }

  /** copies of the shapes a little lower-right; returns the new ids */
  duplicateShapes(index: number, ids: number[]): number[] {
    return this.edit(() => {
      const { p, doc, tree } = this.slideDoc(index);
      const out: number[] = [];
      for (const e of kids(tree).filter((x) => ids.includes(idOf(x) ?? -1))) {
        const c = e.cloneNode(true) as Element;
        const id = nextId(tree, out);
        for (const pr of Array.from(c.getElementsByTagNameNS(NS.p, "cNvPr"))) pr.setAttribute("id", String(id + out.length * 0));
        // nested members of a group need their own ids too
        const nested = Array.from(c.getElementsByTagNameNS(NS.p, "cNvPr"));
        nested.forEach((pr, i) => pr.setAttribute("id", String(id + i)));
        const off = path(xfrmOf(c), "off");
        if (off) {
          off.setAttribute("x", String((numAttr(off, "x") ?? 0) + 190500));
          off.setAttribute("y", String((numAttr(off, "y") ?? 0) + 190500));
        }
        e.after(c);
        out.push(id, ...nested.slice(1).map((_, i) => id + i + 1));
      }
      this.put(p, doc);
      return out.filter((x, i) => i === 0 || !out.slice(0, i).includes(x));
    });
  }

  /** the shapes as they are (for ⌘C): XML of each top-level element plus the slide's links they use */
  copyShapes(index: number, ids: number[]): ShapeClip | null {
    const { p, tree } = this.slideDoc(index);
    const els = kids(tree).filter((x) => ids.includes(idOf(x) ?? -1));
    if (!els.length) return null;
    const rels = this.rels(p);
    const used: ShapeClip["rels"] = {};
    for (const e of els)
      for (const n of [e, ...Array.from(e.getElementsByTagName("*"))])
        for (const a of Array.from(n.attributes))
          if (a.namespaceURI === NS.r) {
            const r = rels.get(a.value);
            if (r) used[a.value] = { type: r.type, target: r.target, external: r.external };
          }
    const ser = new XMLSerializer();
    return { from: p, xml: els.map((e) => ser.serializeToString(e)), rels: used };
  }

  /**
   * pastes copied shapes onto a slide (one undo step). On the slide they came from, the copies sit a
   * little lower-right; elsewhere, in the same place. Links (pictures) are carried over. Returns new ids.
   */
  pasteShapes(index: number, clip: ShapeClip, nudge: number): number[] {
    return this.edit(() => {
      const { p, doc, tree } = this.slideDoc(index);
      // links the shapes need on this slide
      const map = new Map<string, string>();
      const rels = Object.entries(clip.rels);
      if (rels.length) {
        const rp = relsPathOf(p);
        if (!this.parts.has(rp)) {
          this.parts.set(rp, `${XML_HEAD}<Relationships xmlns="${NS.rel}"></Relationships>`);
          if (!this.order.includes(rp)) this.order.push(rp);
        }
        const rd = this.xml(rp);
        const used = new Set(kids(rd.documentElement, "Relationship").map((r) => r.getAttribute("Id")));
        for (const [old, r] of rels) {
          if (clip.from === p) {
            map.set(old, old);
            continue;
          }
          let k = 1;
          while (used.has(`rId${k}`)) k++;
          used.add(`rId${k}`);
          const rel = rd.createElementNS(NS.rel, "Relationship");
          rel.setAttribute("Id", `rId${k}`);
          rel.setAttribute("Type", r.type);
          rel.setAttribute("Target", r.external ? r.target : relativePart(p, r.target));
          if (r.external) rel.setAttribute("TargetMode", "External");
          rd.documentElement.appendChild(rel);
          map.set(old, `rId${k}`);
        }
        this.put(rp, rd);
      }
      const out: number[] = [];
      for (const xml of clip.xml) {
        const parsed = new DOMParser().parseFromString(xml, "application/xml").documentElement;
        if (parsed.localName === "parsererror") continue;
        const c = doc.importNode(parsed, true) as Element;
        // fresh ids for the shape and any members
        const prs = Array.from(c.getElementsByTagNameNS(NS.p, "cNvPr"));
        // inserted shapes are in the tree already, so nextId sees their ids
        const first = nextId(tree);
        prs.forEach((pr, i) => pr.setAttribute("id", String(first + i)));
        for (const n of [c, ...Array.from(c.getElementsByTagName("*"))])
          for (const a of Array.from(n.attributes)) if (a.namespaceURI === NS.r && map.has(a.value)) a.value = map.get(a.value)!;
        const off = path(xfrmOf(c), "off");
        if (off && nudge) {
          off.setAttribute("x", String((numAttr(off, "x") ?? 0) + nudge));
          off.setAttribute("y", String((numAttr(off, "y") ?? 0) + nudge));
        }
        insertShape(tree, c);
        out.push(first);
      }
      this.put(p, doc);
      return out;
    });
  }

  /** puts top-level shapes into one group (p:grpSp) where the top-most of them was; returns its id */
  groupShapes(index: number, ids: number[], name?: string): number | null {
    const shapes = this.slides()[index]?.shapes.filter((s) => ids.includes(s.id)) ?? [];
    if (shapes.length < 2) return null;
    return this.edit(() => {
      const { p, doc, tree } = this.slideDoc(index);
      const els = kids(tree).filter((x) => ids.includes(idOf(x) ?? -1));
      if (els.length < 2) return null;
      const r = (n: number) => String(Math.round(n));
      const x0 = Math.min(...shapes.map((s) => s.x));
      const y0 = Math.min(...shapes.map((s) => s.y));
      const x1 = Math.max(...shapes.map((s) => s.x + s.w));
      const y1 = Math.max(...shapes.map((s) => s.y + s.h));
      const id = nextId(tree);
      const g = new DOMParser().parseFromString(
        `<p:grpSp xmlns:p="${NS.p}" xmlns:a="${NS.a}"><p:nvGrpSpPr><p:cNvPr id="${id}" name="${esc(name ?? `그룹 ${id}`)}"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>` +
          `<p:grpSpPr><a:xfrm><a:off x="${r(x0)}" y="${r(y0)}"/><a:ext cx="${r(x1 - x0)}" cy="${r(y1 - y0)}"/><a:chOff x="${r(x0)}" y="${r(y0)}"/><a:chExt cx="${r(x1 - x0)}" cy="${r(y1 - y0)}"/></a:xfrm></p:grpSpPr></p:grpSp>`,
        "application/xml",
      ).documentElement;
      const grp = doc.importNode(g, true) as Element;
      els[els.length - 1].after(grp);
      for (const e of els) {
        // a placeholder without its own place gets the one it showed at
        if (!xfrmOf(e)) ensureXfrm(doc, e, shapes.find((s) => s.id === idOf(e)));
        grp.appendChild(e);
      }
      this.put(p, doc);
      return id;
    });
  }

  /** takes a group's members out onto the slide in its place; returns their ids ([] if not a group) */
  ungroupShapes(index: number, id: number): number[] {
    return this.edit(() => {
      const { p, doc, el } = this.shapeEl(index, id);
      if (el.localName !== "grpSp") return [];
      const xf = xfrmOf(el);
      const g = boxOfXfrm(xf);
      const co = kid(xf, "chOff");
      const ce = kid(xf, "chExt");
      const cx = numAttr(co, "x") ?? g?.x ?? 0;
      const cy = numAttr(co, "y") ?? g?.y ?? 0;
      const sx = g && ce && (numAttr(ce, "cx") ?? 0) > 0 ? g.w / numAttr(ce, "cx")! : 1;
      const sy = g && ce && (numAttr(ce, "cy") ?? 0) > 0 ? g.h / numAttr(ce, "cy")! : 1;
      const members = kids(el).filter((k) => idOf(k) != null && k.localName !== "nvGrpSpPr");
      const out: number[] = [];
      let at: Element = el;
      for (const m of members) {
        const mx = xfrmOf(m);
        const off = kid(mx, "off");
        const ext = kid(mx, "ext");
        if (g && off) {
          off.setAttribute("x", String(Math.round(g.x + ((numAttr(off, "x") ?? 0) - cx) * sx)));
          off.setAttribute("y", String(Math.round(g.y + ((numAttr(off, "y") ?? 0) - cy) * sy)));
        }
        if (ext) {
          ext.setAttribute("cx", String(Math.round((numAttr(ext, "cx") ?? 0) * sx)));
          ext.setAttribute("cy", String(Math.round((numAttr(ext, "cy") ?? 0) * sy)));
        }
        at.after(m);
        at = m;
        out.push(idOf(m)!);
      }
      el.remove();
      this.put(p, doc);
      return out;
    });
  }

  /** z-order: "front" | "back" | "forward" | "backward" */
  arrange(index: number, id: number, how: "front" | "back" | "forward" | "backward") {
    this.edit(() => {
      const { p, doc, tree, el } = this.shapeEl(index, id);
      const list = kids(tree).filter((e) => idOf(e) != null && e.localName !== "nvGrpSpPr");
      const at = list.indexOf(el);
      if (how === "front" || (how === "forward" && at < list.length - 1)) {
        const ref = how === "front" ? list[list.length - 1] : list[at + 1];
        if (ref !== el) ref.after(el);
      } else if (how === "back" || (how === "backward" && at > 0)) {
        const ref = how === "back" ? list[0] : list[at - 1];
        if (ref !== el) ref.before(el);
      }
      this.put(p, doc);
    });
  }

  /** moves a slide from one place in the show to another */
  moveSlide(from: number, to: number) {
    this.edit(() => {
      const doc = this.xml("ppt/presentation.xml");
      const list = kids(kid(doc.documentElement, "sldIdLst"), "sldId");
      const el = list[from];
      if (!el || to < 0 || to >= list.length || from === to) return;
      const ref = list[to];
      if (to > from) ref.after(el);
      else ref.before(el);
      this.put("ppt/presentation.xml", doc);
    });
  }

  /** a copy of a slide right after it (blank: same layout, no shapes); returns its index */
  duplicateSlide(index: number, blank = false): number {
    return this.edit(() => {
      const src = this.slidePaths()[index];
      if (!src) throw new Error("슬라이드가 없어요");
      let n = 1;
      while (this.parts.has(`ppt/slides/slide${n}.xml`)) n++;
      const p = `ppt/slides/slide${n}.xml`;
      // the slide
      const doc = new DOMParser().parseFromString(this.parts.get(src) as string, "application/xml");
      if (blank) {
        const tree = path(doc.documentElement, "cSld", "spTree");
        for (const e of kids(tree)) if (!["nvGrpSpPr", "grpSpPr"].includes(e.localName)) e.remove();
      }
      this.put(p, doc);
      if (!this.order.includes(p)) this.order.push(p);
      // its links, without the original's notes and comments (those belong to it alone)
      const srp = relsPathOf(src);
      if (this.parts.has(srp)) {
        const rd = new DOMParser().parseFromString(this.parts.get(srp) as string, "application/xml");
        for (const r of kids(rd.documentElement, "Relationship")) {
          const t = r.getAttribute("Type") ?? "";
          if (/\/(notesSlide|comments|tags)$/.test(t)) r.remove();
          else if (blank && !/\/slideLayout$/.test(t)) r.remove();
        }
        const rp = relsPathOf(p);
        this.put(rp, rd);
        if (!this.order.includes(rp)) this.order.push(rp);
      }
      // content type
      const ct = this.xml("[Content_Types].xml");
      const o = ct.createElementNS(NS.ct, "Override");
      o.setAttribute("PartName", `/${p}`);
      o.setAttribute("ContentType", SLIDE_CT);
      ct.documentElement.appendChild(o);
      this.put("[Content_Types].xml", ct);
      // presentation: link + place in the show
      const prp = "ppt/_rels/presentation.xml.rels";
      const pr = this.xml(prp);
      const used = new Set(kids(pr.documentElement, "Relationship").map((r) => r.getAttribute("Id")));
      let k = 1;
      while (used.has(`rId${k}`)) k++;
      const rel = pr.createElementNS(NS.rel, "Relationship");
      rel.setAttribute("Id", `rId${k}`);
      rel.setAttribute("Type", `${REL}slide`);
      rel.setAttribute("Target", relativePart("ppt/presentation.xml", p));
      pr.documentElement.appendChild(rel);
      this.put(prp, pr);
      const pres = this.xml("ppt/presentation.xml");
      const lst = kid(pres.documentElement, "sldIdLst")!;
      const ids = kids(lst, "sldId");
      const sid = Math.max(255, ...ids.map((s) => numAttr(s, "id") ?? 0)) + 1;
      const s = pres.createElementNS(NS.p, "p:sldId");
      s.setAttribute("id", String(sid));
      s.setAttributeNS(NS.r, "r:id", `rId${k}`);
      if (ids[index]) ids[index].after(s);
      else lst.appendChild(s);
      this.put("ppt/presentation.xml", pres);
      return index + 1;
    });
  }

  // ── speaker notes ──
  // A slide's notes live in its own notesSlide part (linked from the slide), in the body
  // placeholder. Writing them makes that part — and, for a deck that has none, a notes master with
  // its theme — so PowerPoint shows them in its notes pane.

  /** the slide's speaker notes as plain lines ("" when it has none) */
  notes(index: number): string {
    const p = this.slidePaths()[index];
    const np = p && this.relOfType(p, "notesSlide");
    if (!np || typeof this.parts.get(np) !== "string") return "";
    const body = notesBody(this.xml(np));
    if (!body) return "";
    return kids(kid(body, "txBody"), "p")
      .map((para) =>
        kids(para)
          .map((r) => (r.localName === "br" ? "\n" : r.localName === "r" || r.localName === "fld" ? kid(r, "t")?.textContent ?? "" : ""))
          .join(""),
      )
      .join("\n")
      .replace(/\s+$/, "");
  }

  /** replaces the slide's speaker notes (one undo step) */
  setNotes(index: number, text: string) {
    const p = this.slidePaths()[index];
    if (!p) throw new Error(`슬라이드 ${index + 1}이(가) 없어요`);
    const clean = text.replace(/\r\n?/g, "\n").replace(/\s+$/, "");
    if (clean === this.notes(index)) return;
    this.edit(() => {
      let np = this.relOfType(p, "notesSlide");
      if (!np || typeof this.parts.get(np) !== "string") np = this.makeNotesSlide(p);
      const doc = this.xml(np);
      let body = notesBody(doc);
      if (!body) {
        const tree = path(doc.documentElement, "cSld", "spTree");
        if (!tree) throw new Error("노트 구조가 이상해요");
        const id = nextId(tree);
        body = doc.importNode(parseEl(notesBodyXml(id)), true) as Element;
        tree.appendChild(body);
      }
      let tx = kid(body, "txBody");
      if (!tx) {
        tx = doc.importNode(parseEl(`<p:txBody xmlns:p="${NS.p}" xmlns:a="${NS.a}"><a:bodyPr/><a:lstStyle/></p:txBody>`), true) as Element;
        body.appendChild(tx);
      }
      for (const para of kids(tx, "p")) para.remove();
      const lines = clean ? clean.split("\n") : [""];
      for (const line of lines) {
        const xml = line
          ? `<a:p xmlns:a="${NS.a}"><a:r><a:rPr lang="ko-KR" dirty="0"/><a:t>${esc(line)}</a:t></a:r></a:p>`
          : `<a:p xmlns:a="${NS.a}"><a:endParaRPr lang="ko-KR" dirty="0"/></a:p>`;
        tx.appendChild(doc.importNode(parseEl(xml), true));
      }
      this.put(np, doc);
    });
  }

  /** a part's new relationship to another part; returns its id */
  private addRel(from: string, type: string, to: string): string {
    const rp = relsPathOf(from);
    if (!this.parts.has(rp)) {
      this.parts.set(rp, `${XML_HEAD}<Relationships xmlns="${NS.rel}"></Relationships>`);
      if (!this.order.includes(rp)) this.order.push(rp);
    }
    const rd = this.xml(rp);
    const used = new Set(kids(rd.documentElement, "Relationship").map((r) => r.getAttribute("Id")));
    let k = 1;
    while (used.has(`rId${k}`)) k++;
    const rel = rd.createElementNS(NS.rel, "Relationship");
    rel.setAttribute("Id", `rId${k}`);
    rel.setAttribute("Type", REL + type);
    rel.setAttribute("Target", relativePart(from, to));
    rd.documentElement.appendChild(rel);
    this.put(rp, rd);
    return `rId${k}`;
  }

  /** a new XML part with its content type */
  private addPart(p: string, xml: string, contentType: string) {
    this.parts.set(p, xml);
    if (!this.order.includes(p)) this.order.push(p);
    const ct = this.xml("[Content_Types].xml");
    for (const o of kids(ct.documentElement, "Override")) if (o.getAttribute("PartName") === `/${p}`) o.remove();
    const o = ct.createElementNS(NS.ct, "Override");
    o.setAttribute("PartName", `/${p}`);
    o.setAttribute("ContentType", contentType);
    ct.documentElement.appendChild(o);
    this.put("[Content_Types].xml", ct);
  }

  private freePart(pattern: (n: number) => string): string {
    let n = 1;
    while (this.parts.has(pattern(n))) n++;
    return pattern(n);
  }

  /** the deck's notes master, made (with a theme) when there is none */
  private notesMaster(): string {
    const prp = "ppt/presentation.xml";
    const have = this.relOfType(prp, "notesMaster");
    if (have && this.parts.has(have)) return have;
    const nm = this.freePart((n) => `ppt/notesMasters/notesMaster${n}.xml`);
    this.addPart(nm, NOTES_MASTER_XML, CT + "notesMaster+xml");
    // its own theme: a copy of the slides' theme when there is one, else a plain one
    const sm = this.relOfType(prp, "slideMaster");
    const st = sm ? this.relOfType(sm, "theme") : undefined;
    const src = st ? this.parts.get(st) : undefined;
    const th = this.freePart((n) => `ppt/theme/theme${n}.xml`);
    this.addPart(th, typeof src === "string" ? src : PLAIN_THEME_XML, "application/vnd.openxmlformats-officedocument.theme+xml");
    this.addRel(nm, "theme", th);
    const rid = this.addRel(prp, "notesMaster", nm);
    const pres = this.xml(prp);
    const root = pres.documentElement;
    let lst = kid(root, "notesMasterIdLst");
    if (!lst) {
      lst = pres.createElementNS(NS.p, "p:notesMasterIdLst");
      const after = kid(root, "sldMasterIdLst");
      if (after) after.after(lst);
      else root.insertBefore(lst, kids(root).find((e) => ["handoutMasterIdLst", "sldIdLst", "sldSz"].includes(e.localName)) ?? root.firstChild);
    }
    for (const e of kids(lst)) e.remove();
    const id = pres.createElementNS(NS.p, "p:notesMasterId");
    id.setAttributeNS(NS.r, "r:id", rid);
    lst.appendChild(id);
    this.put(prp, pres);
    return nm;
  }

  /** a new, empty notesSlide for a slide; returns its path */
  private makeNotesSlide(slide: string): string {
    const nm = this.notesMaster();
    const np = this.freePart((n) => `ppt/notesSlides/notesSlide${n}.xml`);
    this.addPart(np, NOTES_SLIDE_XML, CT + "notesSlide+xml");
    this.addRel(np, "notesMaster", nm);
    this.addRel(np, "slide", slide);
    // a stale link (to a part that's gone) is replaced
    const rp = relsPathOf(slide);
    if (this.parts.has(rp)) {
      const rd = this.xml(rp);
      for (const r of kids(rd.documentElement, "Relationship")) if (r.getAttribute("Type") === REL + "notesSlide") r.remove();
      this.put(rp, rd);
    }
    this.addRel(slide, "notesSlide", np);
    return np;
  }

  deleteSlide(index: number) {
    this.edit(() => {
      const paths = this.slidePaths();
      const p = paths[index];
      if (!p) return;
      if (paths.length <= 1) throw new Error("마지막 슬라이드는 지울 수 없어요");
      const notes = this.relOfType(p, "notesSlide");
      const prp = "ppt/_rels/presentation.xml.rels";
      const pr = this.xml(prp);
      const rel = kids(pr.documentElement, "Relationship").find((r) => resolvePart("ppt/presentation.xml", r.getAttribute("Target") ?? "") === p);
      const rid = rel?.getAttribute("Id");
      rel?.remove();
      this.put(prp, pr);
      const pres = this.xml("ppt/presentation.xml");
      for (const s of kids(kid(pres.documentElement, "sldIdLst"), "sldId")) if (s.getAttributeNS(NS.r, "id") === rid) s.remove();
      this.put("ppt/presentation.xml", pres);
      const ct = this.xml("[Content_Types].xml");
      for (const part of [p, notes].filter((x): x is string => !!x)) {
        this.parts.delete(part);
        this.parts.delete(relsPathOf(part));
        for (const o of kids(ct.documentElement, "Override")) if (o.getAttribute("PartName") === `/${part}`) o.remove();
      }
      this.put("[Content_Types].xml", ct);
    });
  }
}

// ── shapes ─────────────────────────────

interface Ctx {
  part: string;
  layout?: string;
  master?: string;
  th: Theme;
  deck: Deck;
}

/** child coordinates → slide coordinates (groups) */
type Tf = (b: Box) => Box;
const identity: Tf = (b) => b;

const idOf = (el: Element): number | undefined => numAttr(cNvPrOf(el), "id");
function cNvPrOf(el: Element): Element | null {
  const nv = kids(el).find((k) => k.localName.startsWith("nv"));
  return kid(nv, "cNvPr");
}
function xfrmOf(el: Element): Element | null {
  if (el.localName === "graphicFrame") return kid(el, "xfrm");
  return kid(kid(el, "spPr") ?? kid(el, "grpSpPr"), "xfrm");
}
function nextId(tree: Element, taken: number[] = []): number {
  const ids = Array.from(tree.getElementsByTagNameNS(NS.p, "cNvPr")).map((e) => numAttr(e, "id") ?? 0);
  return Math.max(1, ...ids, ...taken) + 1;
}
function insertShape(tree: Element, el: Element) {
  const ext = kid(tree, "extLst");
  tree.insertBefore(el, ext);
}
function ensureXfrm(doc: XMLDocument, el: Element, inherited?: Box): Element {
  let xf = xfrmOf(el);
  if (xf) return xf;
  if (el.localName === "graphicFrame") {
    xf = doc.createElementNS(NS.p, "p:xfrm");
    el.insertBefore(xf, kid(el, "graphic"));
  } else {
    let pr = kid(el, "spPr") ?? kid(el, "grpSpPr");
    if (!pr) {
      pr = doc.createElementNS(NS.p, el.localName === "grpSp" ? "p:grpSpPr" : "p:spPr");
      const nv = kids(el).find((k) => k.localName.startsWith("nv"));
      el.insertBefore(pr, nv ? nv.nextSibling : el.firstChild);
    }
    xf = doc.createElementNS(NS.a, "a:xfrm");
    pr.insertBefore(xf, pr.firstChild);
  }
  if (inherited) {
    const off = doc.createElementNS(NS.a, "a:off");
    off.setAttribute("x", String(Math.round(inherited.x)));
    off.setAttribute("y", String(Math.round(inherited.y)));
    const ext = doc.createElementNS(NS.a, "a:ext");
    ext.setAttribute("cx", String(Math.round(inherited.w)));
    ext.setAttribute("cy", String(Math.round(inherited.h)));
    xf.append(off, ext);
  }
  return xf;
}
/** the shape's a:effectLst as XML text, or null when it has none */
function effectXml(spPr: Element | null): string | null {
  const e = spPr ? kid(spPr, "effectLst") : null;
  return e && e.childNodes.length ? new XMLSerializer().serializeToString(e) : null;
}
/** the first run's latin typeface as written (falls back to the paragraph end mark) */
function firstLatin(sp: Element): string | null {
  const body = kid(sp, "txBody");
  const p = body ? kid(body, "p") : null;
  const rp = (p && kid(kids(p, "r")[0] ?? null, "rPr")) || (p && kid(p, "endParaRPr")) || null;
  return rp ? kid(rp, "latin")?.getAttribute("typeface") ?? null : null;
}
/** inserts a child after the last of the named siblings that exist (else first) */
function placeAfter(parent: Element, node: Element, names: string[]) {
  const prev = kids(parent).filter((k) => names.includes(k.localName)).pop();
  parent.insertBefore(node, prev ? prev.nextSibling : parent.firstChild);
}
function solid(doc: XMLDocument, color: string): Element {
  const f = doc.createElementNS(NS.a, "a:solidFill");
  const c = doc.createElementNS(NS.a, "a:srgbClr");
  c.setAttribute("val", color.replace("#", "").toUpperCase().slice(0, 6));
  f.appendChild(c);
  return f;
}
function cloneAs(doc: XMLDocument, el: Element, qname: string): Element {
  const out = doc.createElementNS(NS.a, qname);
  for (const a of Array.from(el.attributes)) out.setAttribute(a.name, a.value);
  for (const c of Array.from(el.childNodes)) out.appendChild(c.cloneNode(true));
  return out;
}
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// ── speaker notes parts ─────────────────────────────

const CT = "application/vnd.openxmlformats-officedocument.presentationml.";
const parseEl = (xml: string) => new DOMParser().parseFromString(xml, "application/xml").documentElement;

/** the notes text placeholder (ph type="body") of a notesSlide */
function notesBody(doc: XMLDocument): Element | null {
  const tree = path(doc.documentElement, "cSld", "spTree");
  return kids(tree, "sp").find((sp) => path(sp, "nvSpPr", "nvPr", "ph")?.getAttribute("type") === "body") ?? null;
}
const notesBodyXml = (id: number) =>
  `<p:sp xmlns:p="${NS.p}" xmlns:a="${NS.a}"><p:nvSpPr><p:cNvPr id="${id}" name="Notes Placeholder ${id - 1}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="ko-KR" dirty="0"/></a:p></p:txBody></p:sp>`;
const GRP = `<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>`;
const NSDECL = `xmlns:a="${NS.a}" xmlns:r="${NS.r}" xmlns:p="${NS.p}"`;
const NOTES_SLIDE_XML =
  `${XML_HEAD}<p:notes ${NSDECL}><p:cSld><p:spTree>${GRP}` +
  `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image Placeholder 1"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp>` +
  notesBodyXml(3).replace(/ xmlns:[ap]="[^"]+"/g, "") +
  `</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>`;
const NOTES_MASTER_XML =
  `${XML_HEAD}<p:notesMaster ${NSDECL}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree>${GRP}` +
  `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image Placeholder 1"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg" idx="2"/></p:nvPr></p:nvSpPr>` +
  `<p:spPr><a:xfrm><a:off x="685800" y="1143000"/><a:ext cx="5486400" cy="3086100"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/><a:ln w="12700"><a:solidFill><a:prstClr val="black"/></a:solidFill></a:ln></p:spPr></p:sp>` +
  `<p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes Placeholder 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" sz="quarter" idx="3"/></p:nvPr></p:nvSpPr>` +
  `<p:spPr><a:xfrm><a:off x="685800" y="4400550"/><a:ext cx="5486400" cy="3600450"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>` +
  `<p:txBody><a:bodyPr vert="horz" lIns="91440" tIns="45720" rIns="91440" bIns="45720" rtlCol="0"/><a:lstStyle/><a:p><a:pPr lvl="0"/><a:r><a:rPr lang="ko-KR"/><a:t>마스터 텍스트 스타일 편집</a:t></a:r></a:p></p:txBody></p:sp>` +
  `</p:spTree></p:cSld>` +
  `<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>` +
  `<p:notesStyle>` +
  [0, 1, 2, 3, 4]
    .map(
      (l) =>
        `<a:lvl${l + 1}pPr marL="${l * 457200}" algn="l" defTabSz="914400" rtl="0" eaLnBrk="1" latinLnBrk="0" hangingPunct="1"><a:defRPr sz="1200" kern="1200"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/><a:ea typeface="+mn-ea"/><a:cs typeface="+mn-cs"/></a:defRPr></a:lvl${l + 1}pPr>`,
    )
    .join("") +
  `</p:notesStyle></p:notesMaster>`;
const themeFill = (c: string) => `<a:solidFill><a:schemeClr val="${c}"/></a:solidFill>`;
const PLAIN_THEME_XML =
  `${XML_HEAD}<a:theme xmlns:a="${NS.a}" name="Office Theme"><a:themeElements>` +
  `<a:clrScheme name="Office"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1>` +
  `<a:dk2><a:srgbClr val="44546A"/></a:dk2><a:lt2><a:srgbClr val="E7E6E6"/></a:lt2><a:accent1><a:srgbClr val="4472C4"/></a:accent1><a:accent2><a:srgbClr val="ED7D31"/></a:accent2>` +
  `<a:accent3><a:srgbClr val="A5A5A5"/></a:accent3><a:accent4><a:srgbClr val="FFC000"/></a:accent4><a:accent5><a:srgbClr val="5B9BD5"/></a:accent5><a:accent6><a:srgbClr val="70AD47"/></a:accent6>` +
  `<a:hlink><a:srgbClr val="0563C1"/></a:hlink><a:folHlink><a:srgbClr val="954F72"/></a:folHlink></a:clrScheme>` +
  `<a:fontScheme name="Office"><a:majorFont><a:latin typeface="Calibri Light"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme>` +
  `<a:fmtScheme name="Office"><a:fillStyleLst>${themeFill("phClr")}${themeFill("phClr")}${themeFill("phClr")}</a:fillStyleLst>` +
  `<a:lnStyleLst>${[6350, 12700, 19050].map((w) => `<a:ln w="${w}">${themeFill("phClr")}</a:ln>`).join("")}</a:lnStyleLst>` +
  `<a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>` +
  `<a:bgFillStyleLst>${themeFill("phClr")}${themeFill("phClr")}${themeFill("phClr")}</a:bgFillStyleLst></a:fmtScheme>` +
  `</a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>`;

function boxOfXfrm(xf: Element | null): (Box & { rot: number; flipH: boolean; flipV: boolean }) | null {
  const off = kid(xf, "off");
  const ext = kid(xf, "ext");
  if (!off || !ext) return null;
  return {
    x: numAttr(off, "x") ?? 0,
    y: numAttr(off, "y") ?? 0,
    w: numAttr(ext, "cx") ?? 0,
    h: numAttr(ext, "cy") ?? 0,
    rot: (numAttr(xf, "rot") ?? 0) / 60000,
    flipH: xf?.getAttribute("flipH") === "1",
    flipV: xf?.getAttribute("flipV") === "1",
  };
}

const PH_LABEL: Record<string, string> = { title: "제목", ctrTitle: "제목", subTitle: "부제목", body: "본문", obj: "본문", pic: "그림", tbl: "표", chart: "차트", dt: "날짜", ftr: "바닥글", sldNum: "슬라이드 번호" };
export const placeholderLabel = (t: string | null) => (t ? PH_LABEL[t] ?? t : null);

function readShape(el: Element, c: Ctx, tf: Tf): Shape | null {
  const kind0 = el.localName;
  if (!["sp", "pic", "cxnSp", "grpSp", "graphicFrame"].includes(kind0)) return null;
  const nvPr = cNvPrOf(el);
  const id = numAttr(nvPr, "id") ?? 0;
  const name = nvPr?.getAttribute("name") ?? "";
  const ph = path(kids(el).find((k) => k.localName.startsWith("nv")) ?? null, "nvPr", "ph");
  const chain = c.deck._ph(ph, c.layout, c.master);
  let raw = boxOfXfrm(xfrmOf(el));
  for (const inh of chain) if (!raw) raw = boxOfXfrm(xfrmOf(inh));
  if (!raw) return null;
  const box = tf(raw);
  const spPr = kid(el, "spPr");
  const style = kid(el, "style");
  const base: Shape = {
    id,
    name,
    kind: "other",
    geom: path(spPr, "prstGeom")?.getAttribute("prst") ?? (path(spPr, "custGeom") ? "custom" : ""),
    adj: readAdj(path(spPr, "prstGeom")),
    ...box,
    rot: raw.rot,
    flipH: raw.flipH,
    flipV: raw.flipV,
    fill: null,
    line: null,
    effects: effectXml(spPr),
    fontFace: firstLatin(el),
    paras: [],
    anchor: "t",
    inset: [91440, 45720, 91440, 45720],
    vertical: false,
    image: null,
    placeholder: ph ? ph.getAttribute("type") ?? "obj" : null,
    children: [],
    table: null,
    text: "",
    textable: kind0 === "sp",
  };
  // fill and line: the shape's own, then its placeholder's, then its style
  if (kind0 !== "grpSp" && kind0 !== "graphicFrame") {
    let fill = c.deck._fill(spPr, c.th);
    for (const inh of chain) if (fill === undefined) fill = c.deck._fill(kid(inh, "spPr"), c.th);
    if (fill === undefined && style && (numAttr(kid(style, "fillRef"), "idx") ?? 0) > 0) fill = c.deck._color(kid(style, "fillRef"), c.th);
    base.fill = fill ?? null;
    const ln = kid(spPr, "ln");
    const lnRef = kid(style, "lnRef");
    if (ln && kid(ln, "noFill")) base.line = null;
    else {
      const color = (ln && c.deck._color(kid(ln, "solidFill"), c.th)) || (lnRef && (numAttr(lnRef, "idx") ?? 0) > 0 ? c.deck._color(lnRef, c.th) : undefined);
      if (color) base.line = { color, width: numAttr(ln, "w") ?? 12700, ...readLineStyle(ln) };
    }
    base.shadow = readShadow(spPr, (e) => c.deck._color(e, c.th));
  }
  if (kind0 === "cxnSp") {
    const off = !!kid(kid(spPr, "ln"), "noFill");
    return { ...base, kind: "line", textable: false, line: base.line ?? (off ? null : { color: "#000000", width: 12700, ...readLineStyle(kid(spPr, "ln")) }) };
  }
  if (kind0 === "grpSp") {
    const xf = xfrmOf(el);
    const co = kid(xf, "chOff");
    const ce = kid(xf, "chExt");
    const cx = numAttr(co, "x") ?? raw.x;
    const cy = numAttr(co, "y") ?? raw.y;
    const sx = raw.w / (numAttr(ce, "cx") || raw.w || 1);
    const sy = raw.h / (numAttr(ce, "cy") || raw.h || 1);
    const inner: Tf = (b) => tf({ x: raw!.x + (b.x - cx) * sx, y: raw!.y + (b.y - cy) * sy, w: b.w * sx, h: b.h * sy });
    const children = kids(el)
      .map((k) => readShape(k, c, inner))
      .filter((s): s is Shape => !!s);
    return { ...base, kind: "group", children, textable: false, text: children.map((ch) => ch.text).filter(Boolean).join("\n") };
  }
  if (kind0 === "pic") {
    const blip = path(el, "blipFill", "blip");
    const rid = blip?.getAttributeNS(NS.r, "embed") ?? "";
    const t = c.deck._rels(c.part).get(rid);
    return { ...base, kind: "pic", image: t && !t.external ? c.deck._media(t.target) : null, textable: false };
  }
  if (kind0 === "graphicFrame") {
    const data = path(el, "graphic", "graphicData");
    const uri = data?.getAttribute("uri") ?? "";
    if (uri.endsWith("/table")) {
      const tbl = kid(data, "tbl");
      const table = kids(tbl, "tr").map((tr) => kids(tr, "tc").map((tc) => kids(kid(tc, "txBody"), "p").map(plainOfPara).join("\n")));
      const tableInfo = readTable(tbl, (e) => c.deck._color(e, c.th), (v) => c.th.colors.get(v) ?? c.th.colors.get({ lt1: "bg1", dk1: "tx1" }[v] ?? ""));
      return { ...base, kind: "table", table, tableInfo, textable: false, text: table.map((r) => r.join("\t")).join("\n") };
    }
    return { ...base, kind: uri.includes("chart") ? "chart" : "other", textable: false };
  }
  // sp: text
  const body = kid(el, "txBody");
  const bodyPr = kid(body, "bodyPr");
  const inhBodyPr = chain.map((x) => path(x, "txBody", "bodyPr")).filter((x): x is Element => !!x);
  const bp = (name: string) => bodyPr?.getAttribute(name) ?? inhBodyPr.map((b) => b.getAttribute(name)).find((v) => v != null) ?? null;
  const anchor = bp("anchor");
  base.anchor = anchor === "ctr" ? "ctr" : anchor === "b" ? "b" : "t";
  base.inset = [Number(bp("lIns") ?? 91440), Number(bp("tIns") ?? 45720), Number(bp("rIns") ?? 91440), Number(bp("bIns") ?? 45720)];
  base.vertical = /^(vert|eaVert|vert270|wordArtVert)/.test(bp("vert") ?? "");
  const scale = (numAttr(path(bodyPr, "normAutofit"), "fontScale") ?? 100000) / 100000;
  const isTitle = ["title", "ctrTitle"].includes(base.placeholder ?? "");
  const txStyles = c.master ? path(c.deck._xml(c.master).documentElement, "txStyles") : null;
  const masterStyle = kid(txStyles, base.placeholder ? (isTitle ? "titleStyle" : ["body", "obj", "subTitle"].includes(base.placeholder) ? "bodyStyle" : "otherStyle") : "otherStyle");
  const lstStyles = [kid(body, "lstStyle"), ...chain.map((x) => path(x, "txBody", "lstStyle")), masterStyle].filter((x): x is Element => !!x);
  const fontColor = c.deck._color(kid(style, "fontRef"), c.th);
  /** a:buAutoNum counters per level: the next number and the type it counts */
  const nums: { n: number; type: string }[] = [];
  base.paras = kids(body, "p").map((p) => {
    const pPr = kid(p, "pPr");
    const level = numAttr(pPr, "lvl") ?? 0;
    const lvls = lstStyles.map((s) => kid(s, `lvl${level + 1}pPr`)).filter((x): x is Element => !!x);
    const pick = (fn: (e: Element) => string | null | undefined) => {
      for (const e of [pPr, ...lvls]) {
        const v = e ? fn(e) : undefined;
        if (v != null) return v;
      }
      return undefined;
    };
    const algn = pick((e) => e.getAttribute("algn"));
    const bu = [pPr, ...lvls].map((e) => kids(e).find((k) => ["buNone", "buChar", "buAutoNum", "buBlip"].includes(k.localName))).find((x) => !!x);
    let bullet: string | null = bu?.localName === "buChar" ? bu.getAttribute("char") : bu?.localName === "buBlip" ? "•" : null;
    const hasText = kids(p).some((k) => (k.localName === "r" || k.localName === "fld") && kid(k, "t")?.textContent);
    if (bu?.localName === "buAutoNum" && hasText) {
      const type = bu.getAttribute("type") ?? "arabicPeriod";
      const prev = nums[level];
      const n = prev && prev.type === type ? prev.n : numAttr(bu, "startAt") ?? 1;
      bullet = autoNumLabel(type, n);
      nums[level] = { n: n + 1, type };
      nums.length = level + 1;
    } else if (hasText) nums.length = level;
    const lnSpc = [pPr, ...lvls].map((e) => kid(e, "lnSpc")).find((x) => !!x);
    // spcPct is 1/1000 % ("150000"), or "150%" in files written the strict way
    const pctVal = kid(lnSpc, "spcPct")?.getAttribute("val");
    const lnPct = pctVal ? (pctVal.endsWith("%") ? parseFloat(pctVal) * 1000 : Number(pctVal)) || undefined : undefined;
    const lnPts = numAttr(kid(lnSpc, "spcPts"), "val");
    const defs = lvls.map((l) => kid(l, "defRPr")).filter((x): x is Element => !!x);
    const runEls = kids(p).filter((k) => k.localName === "r" || k.localName === "fld" || k.localName === "br");
    const endPr = kid(p, "endParaRPr");
    const runOf = (rPr: Element | null, text: string): Run => {
      const all = [rPr, ...defs];
      const get = (fn: (e: Element) => string | null | undefined) => {
        for (const e of all) {
          const v = e ? fn(e) : undefined;
          if (v != null) return v;
        }
        return undefined;
      };
      const sz = Number(get((e) => e.getAttribute("sz")) ?? 1800) / 100;
      const color = get((e) => (kid(e, "solidFill") ? c.deck._color(kid(e, "solidFill"), c.th) : undefined)) ?? fontColor ?? c.th.colors.get("tx1")?.replace(/^/, "#") ?? "#000000";
      let latin = get((e) => kid(e, "latin")?.getAttribute("typeface")) ?? (isTitle ? "+mj-lt" : "+mn-lt");
      let ea = get((e) => kid(e, "ea")?.getAttribute("typeface")) ?? (isTitle ? "+mj-ea" : "+mn-ea");
      latin = latin === "+mj-lt" ? c.th.major : latin === "+mn-lt" ? c.th.minor : latin;
      ea = ea === "+mj-ea" ? c.th.majorEa : ea === "+mn-ea" ? c.th.minorEa : ea;
      const font = [latin, ea].filter((f) => f && !f.startsWith("+")).map((f) => `"${f}"`).join(", ");
      return {
        text,
        size: Math.max(1, sz * scale),
        color,
        bold: get((e) => e.getAttribute("b")) === "1" || (get((e) => e.getAttribute("b")) == null && false),
        italic: get((e) => e.getAttribute("i")) === "1",
        underline: (get((e) => e.getAttribute("u")) ?? "none") !== "none",
        strike: (get((e) => e.getAttribute("strike")) ?? "noStrike") !== "noStrike",
        font: font ? `${font}, ${FALLBACK_FONTS}` : FALLBACK_FONTS,
      };
    };
    const runs = runEls.map((r) => runOf(kid(r, "rPr"), r.localName === "br" ? "\n" : kid(r, "t")?.textContent ?? ""));
    if (!runs.length) runs.push(runOf(endPr, ""));
    return {
      runs,
      align: (["l", "ctr", "r", "just"].includes(algn ?? "") ? algn : "l") as Para["align"],
      level,
      bullet: bullet || null,
      numbered: bu?.localName === "buAutoNum",
      lineSpacing: lnPct != null ? lnPct / 100000 : 1,
      lineSpacingPt: lnPts != null ? lnPts / 100 : undefined,
    };
  });
  base.text = kids(body, "p").map(plainOfPara).join("\n");
  const isText = !!body && (kid(kid(el, "nvSpPr"), "cNvSpPr")?.getAttribute("txBox") === "1" || (!!base.placeholder && base.fill == null) || (base.fill == null && !base.line));
  return { ...base, kind: isText ? "text" : "shape" };
}

/** a prstGeom's a:avLst values: a:gd name="adj" fmla="val 25000" → { adj: 25000 } (only plain "val N") */
export function readAdj(prstGeom: Element | null): Record<string, number> | undefined {
  const out: Record<string, number> = {};
  for (const gd of kids(kid(prstGeom, "avLst"), "gd")) {
    const m = /^\s*val\s+(-?\d+(?:\.\d+)?)\s*$/.exec(gd.getAttribute("fmla") ?? "");
    const name = gd.getAttribute("name");
    if (m && name) out[name] = Number(m[1]);
  }
  return Object.keys(out).length ? out : undefined;
}

function plainOfPara(p: Element): string {
  return kids(p)
    .map((k) => (k.localName === "br" ? "\n" : k.localName === "r" || k.localName === "fld" ? kid(k, "t")?.textContent ?? "" : ""))
    .join("");
}

/** a shape's display label for lists: its placeholder role, its text, or its name */
export function shapeLabel(s: Shape): string {
  const role = placeholderLabel(s.placeholder);
  const text = s.text.replace(/\s+/g, " ").trim();
  if (role && text) return `${role} · ${text.slice(0, 24)}`;
  if (text && (s.kind === "text" || s.kind === "shape")) return text.slice(0, 28);
  return role ?? s.name ?? `요소 ${s.id}`;
}

/** finds a shape (top-level or inside a group) by id on a slide */
export function findShape(slide: Slide, id: number): { shape: Shape; top: Shape } | null {
  for (const top of slide.shapes) {
    if (top.id === id) return { shape: top, top };
    const stack = [...top.children];
    while (stack.length) {
      const s = stack.pop()!;
      if (s.id === id) return { shape: s, top };
      stack.push(...s.children);
    }
  }
  return null;
}

export type { Rec };
