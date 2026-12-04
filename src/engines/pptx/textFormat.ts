// A shape's text format beyond size/color/bold/italic: its font (a:latin + a:ea), underline (u),
// strikethrough (strike), list (a:buChar • / a:buAutoNum / a:buNone), line spacing (a:lnSpc) and
// where the text sits in the box (a:bodyPr anchor). Reading the numbers for a:buAutoNum is shared
// with model.ts; writing goes through Deck._editSlide so each change is one undo step.
//
// Schema order kept so PowerPoint opens the file:
//   a:pPr  = lnSpc, spcBef, spcAft, buClrTx|buClr, buSzTx|buSzPct|buSzPts, buFontTx|buFont,
//            buNone|buAutoNum|buChar|buBlip, tabLst, defRPr, extLst
//   a:rPr  = ln, (fill), (effect), highlight, uLnTx|uLn, uFillTx|uFill, latin, ea, cs, sym,
//            hlinkClick, hlinkMouseOver, rtl, extLst
//   a:p    = pPr?, (r|br|fld)*, endParaRPr?   ·   p:txBody = bodyPr, lstStyle?, p+
import type { Deck, Shape } from "./model.ts";

const A = "http://schemas.openxmlformats.org/drawingml/2006/main";
const P = "http://schemas.openxmlformats.org/presentationml/2006/main";

export type ListKind = "none" | "bullet" | "number";
export type Anchor = "t" | "ctr" | "b";

export interface TextFormat {
  /** the typeface name; "" when the theme's font is used */
  font: string;
  underline: boolean;
  strike: boolean;
  list: ListKind;
  /** line spacing as a multiple (1 = single) */
  lineSpacing: number;
  anchor: Anchor;
}

/** fonts offered in the picker ("" = the theme's) */
export const FONTS: { name: string; label: string }[] = [
  { name: "", label: "테마 글꼴" },
  { name: "맑은 고딕", label: "맑은 고딕" },
  { name: "나눔고딕", label: "나눔고딕" },
  { name: "Pretendard", label: "Pretendard" },
  { name: "Apple SD Gothic Neo", label: "Apple SD Gothic Neo" },
  { name: "Noto Sans KR", label: "Noto Sans KR" },
  { name: "바탕", label: "바탕" },
  { name: "Arial", label: "Arial" },
  { name: "Helvetica", label: "Helvetica" },
  { name: "Calibri", label: "Calibri" },
  { name: "Times New Roman", label: "Times New Roman" },
  { name: "Georgia", label: "Georgia" },
];

export const LINE_SPACINGS = [1, 1.15, 1.5, 2, 2.5, 3];

const PPR_ORDER = [
  "lnSpc", "spcBef", "spcAft", "buClrTx|buClr", "buSzTx|buSzPct|buSzPts", "buFontTx|buFont",
  "buNone|buAutoNum|buChar|buBlip", "tabLst", "defRPr", "extLst",
];
const RPR_ORDER = [
  "ln", "noFill|solidFill|gradFill|blipFill|pattFill|grpFill", "effectLst|effectDag", "highlight", "uLnTx|uLn",
  "uFillTx|uFill", "latin", "ea", "cs", "sym", "hlinkClick", "hlinkMouseOver", "rtl", "extLst",
];

const kidsOf = (el: Element | null | undefined, local?: string): Element[] =>
  el ? Array.from(el.children).filter((c) => !local || c.localName === local) : [];
const kidOf = (el: Element | null | undefined, local: string) => kidsOf(el, local)[0] ?? null;

const slotOf = (order: string[], local: string) => order.findIndex((s) => s.split("|").includes(local));

/** puts `el` into `parent` at its schema place, replacing whatever filled the same slot */
export function placeInOrder(parent: Element, el: Element, order: string[]) {
  const slot = slotOf(order, el.localName);
  for (const k of kidsOf(parent)) if (slotOf(order, k.localName) === slot) k.remove();
  // unknown children (another namespace) are left where they are; the new one goes before the
  // first child whose slot comes later
  const next = kidsOf(parent).find((k) => slotOf(order, k.localName) > slot);
  parent.insertBefore(el, next ?? null);
}

/** removes the children filling a slot */
function clearSlot(parent: Element, local: string, order: string[]) {
  const slot = slotOf(order, local);
  for (const k of kidsOf(parent)) if (slotOf(order, k.localName) === slot) k.remove();
}

// ── numbering (a:buAutoNum) ──────────────────────────

const roman = (n: number) => {
  const t: [number, string][] = [[1000, "m"], [900, "cm"], [500, "d"], [400, "cd"], [100, "c"], [90, "xc"], [50, "l"], [40, "xl"], [10, "x"], [9, "ix"], [5, "v"], [4, "iv"], [1, "i"]];
  let out = "";
  for (const [v, s] of t) while (n >= v) (out += s), (n -= v);
  return out;
};
const alpha = (n: number) => {
  let out = "";
  for (let x = n; x > 0; x = Math.floor((x - 1) / 26)) out = String.fromCharCode(97 + ((x - 1) % 26)) + out;
  return out;
};

/** the label PowerPoint shows for item n of an a:buAutoNum type ("arabicPeriod", 3 → "3.") */
export function autoNumLabel(type: string, n: number): string {
  const m = /^(arabic|alphaLc|alphaUc|romanLc|romanUc|circleNum)(.*)$/.exec(type);
  const kind = m?.[1] ?? "arabic";
  const tail = m?.[2] ?? "Period";
  let body: string;
  if (kind === "alphaLc") body = alpha(n);
  else if (kind === "alphaUc") body = alpha(n).toUpperCase();
  else if (kind === "romanLc") body = roman(n);
  else if (kind === "romanUc") body = roman(n).toUpperCase();
  else if (kind === "circleNum" && n >= 1 && n <= 20) return String.fromCharCode(0x2460 + n - 1);
  else body = String(n);
  if (tail === "ParenR") return `${body})`;
  if (tail === "ParenBoth") return `(${body})`;
  if (tail === "Minus") return `- ${body} -`;
  if (tail === "Plain" || tail.includes("Plain")) return body;
  return `${body}.`;
}

// ── reading ──────────────────────────────────────

function spOf(doc: XMLDocument, id: number): Element {
  const tree = kidOf(kidOf(doc.documentElement, "cSld"), "spTree");
  for (const c of Array.from(tree?.getElementsByTagNameNS(P, "cNvPr") ?? [])) {
    if (Number(c.getAttribute("id")) !== id) continue;
    const sp = c.parentElement?.parentElement;
    if (sp?.localName === "sp") return sp;
  }
  throw new Error(`요소 ${id}에는 글자를 넣을 수 없어요`);
}

/** every rPr a shape's text uses (runs, fields, paragraph ends) — made when a run has none */
function runProps(doc: XMLDocument, body: Element): Element[] {
  const out: Element[] = [];
  for (const p of kidsOf(body, "p")) {
    for (const r of kidsOf(p).filter((k) => k.localName === "r" || k.localName === "fld")) {
      let rp = kidOf(r, "rPr");
      if (!rp) r.insertBefore((rp = doc.createElementNS(A, "a:rPr")), r.firstChild);
      out.push(rp);
    }
    const end = kidOf(p, "endParaRPr");
    if (end) out.push(end);
  }
  return out;
}

function pPrOf(doc: XMLDocument, p: Element): Element {
  let pPr = kidOf(p, "pPr");
  if (!pPr) p.insertBefore((pPr = doc.createElementNS(A, "a:pPr")), p.firstChild);
  return pPr;
}

/** the shape's own text format: its first run's font, and the look its paragraphs share */
export function textFormatOf(deck: Deck, index: number, shape: Shape): TextFormat {
  let font = "";
  try {
    const path = deck.slidePaths()[index];
    const body = kidOf(spOf(deck._xml(path), shape.id), "txBody");
    const p0 = kidsOf(body, "p").find((p) => kidOf(p, "r")) ?? kidOf(body, "p");
    const rp = kidOf(kidOf(p0, "r"), "rPr") ?? kidOf(p0, "endParaRPr");
    font = kidOf(rp, "ea")?.getAttribute("typeface") ?? kidOf(rp, "latin")?.getAttribute("typeface") ?? "";
    if (font.startsWith("+")) font = "";
  } catch {
    /* not a text shape: the theme's font */
  }
  const runs = shape.paras.flatMap((p) => p.runs).filter((r) => r.text);
  const p0 = shape.paras.find((p) => p.runs.some((r) => r.text)) ?? shape.paras[0];
  return {
    font,
    underline: runs.length > 0 && runs.every((r) => r.underline),
    strike: runs.length > 0 && runs.every((r) => !!r.strike),
    list: !p0?.bullet ? "none" : p0.numbered ? "number" : "bullet",
    lineSpacing: p0?.lineSpacing ?? 1,
    anchor: shape.anchor,
  };
}

// ── writing ──────────────────────────────────────

/** applies the given format to the whole text of each shape; one undo step */
export function setTextFormat(deck: Deck, index: number, ids: number[], patch: Partial<TextFormat>) {
  deck._editSlide(index, (doc) => {
    for (const id of ids) applyTo(doc, spOf(doc, id), patch);
  });
}

function applyTo(doc: XMLDocument, sp: Element, f: Partial<TextFormat>) {
  let body = kidOf(sp, "txBody");
  if (!body) {
    body = doc.createElementNS(P, "p:txBody");
    body.append(doc.createElementNS(A, "a:bodyPr"), doc.createElementNS(A, "a:lstStyle"), doc.createElementNS(A, "a:p"));
    sp.appendChild(body);
  }
  if (f.anchor) {
    let bp = kidOf(body, "bodyPr");
    if (!bp) body.insertBefore((bp = doc.createElementNS(A, "a:bodyPr")), body.firstChild);
    bp.setAttribute("anchor", f.anchor);
  }
  if (f.font != null || f.underline != null || f.strike != null) {
    for (const rp of runProps(doc, body)) {
      if (f.underline != null) {
        if (f.underline) rp.setAttribute("u", "sng");
        else rp.removeAttribute("u");
      }
      if (f.strike != null) {
        if (f.strike) rp.setAttribute("strike", "sngStrike");
        else rp.removeAttribute("strike");
      }
      if (f.font != null) {
        for (const local of ["latin", "ea"]) {
          if (!f.font) {
            clearSlot(rp, local, RPR_ORDER);
            continue;
          }
          const el = doc.createElementNS(A, `a:${local}`);
          el.setAttribute("typeface", f.font);
          placeInOrder(rp, el, RPR_ORDER);
        }
      }
    }
  }
  if (f.list != null || f.lineSpacing != null) {
    for (const p of kidsOf(body, "p")) {
      const pPr = pPrOf(doc, p);
      if (f.lineSpacing != null) {
        const ln = doc.createElementNS(A, "a:lnSpc");
        const pct = doc.createElementNS(A, "a:spcPct");
        pct.setAttribute("val", String(Math.round(f.lineSpacing * 100000)));
        ln.appendChild(pct);
        placeInOrder(pPr, ln, PPR_ORDER);
      }
      if (f.list != null) setList(doc, pPr, f.list);
    }
  }
}

function setList(doc: XMLDocument, pPr: Element, list: ListKind) {
  clearSlot(pPr, "buFont", PPR_ORDER);
  const lvl = Number(pPr.getAttribute("lvl") ?? 0);
  if (list === "none") {
    pPr.removeAttribute("marL");
    pPr.removeAttribute("indent");
    placeInOrder(pPr, doc.createElementNS(A, "a:buNone"), PPR_ORDER);
    return;
  }
  // a hanging indent like PowerPoint's own (0.75cm per step)
  pPr.setAttribute("marL", String(342900 + lvl * 457200));
  pPr.setAttribute("indent", "-342900");
  const font = doc.createElementNS(A, "a:buFont");
  let mark: Element;
  if (list === "bullet") {
    font.setAttribute("typeface", "Arial");
    font.setAttribute("panose", "020B0604020202020204");
    mark = doc.createElementNS(A, "a:buChar");
    mark.setAttribute("char", "•");
  } else {
    font.setAttribute("typeface", "+mj-lt");
    mark = doc.createElementNS(A, "a:buAutoNum");
    mark.setAttribute("type", "arabicPeriod");
  }
  placeInOrder(pPr, font, PPR_ORDER);
  placeInOrder(pPr, mark, PPR_ORDER);
}

export const PPR_SCHEMA_ORDER = PPR_ORDER;
export const RPR_SCHEMA_ORDER = RPR_ORDER;
