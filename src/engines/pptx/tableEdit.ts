// PPTX tables (a:tbl inside p:graphicFrame): reading the details the canvas draws with (column widths,
// row heights, cell fills, borders, merges, text look, the table style's look) and the edits the
// editor makes — a new table, a cell's text, rows above/below, columns left/right, and deleting them.
// Edits patch the slide XML through Deck._editSlide, so each one is one undo step and everything else
// in the table (styles, extLst…) stays as it was.
import type { Deck } from "./model";

const NS_P = "http://schemas.openxmlformats.org/presentationml/2006/main";
const NS_A = "http://schemas.openxmlformats.org/drawingml/2006/main";
export const TABLE_URI = "http://schemas.openxmlformats.org/drawingml/2006/table";
/** PowerPoint's default table look: "보통 스타일 2 - 강조 1" (Medium Style 2 - Accent 1) */
export const DEFAULT_TABLE_STYLE = "{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}";
/** a new row's height (0.4 in, what PowerPoint uses for 18pt text) */
export const ROW_H = 370840;
const DEFAULT_SIZE = 18;

// ── types ─────────────────────────────

export interface CellLine {
  color: string;
  /** EMU */
  width: number;
}

export interface TableCell {
  text: string;
  /** what is drawn: the cell's own fill, else the table style's; null: none */
  fill: string | null;
  color: string;
  /** pt */
  size: number;
  bold: boolean;
  italic: boolean;
  align: "l" | "ctr" | "r" | "just";
  anchor: "t" | "ctr" | "b";
  /** l, t, r, b insets (EMU) */
  margin: [number, number, number, number];
  /** left, right, top, bottom; null: no line */
  border: { l: CellLine | null; r: CellLine | null; t: CellLine | null; b: CellLine | null };
  gridSpan: number;
  rowSpan: number;
  /** covered by a merge to the left / above (not drawn on its own) */
  hMerge: boolean;
  vMerge: boolean;
}

export interface TableInfo {
  /** column widths (EMU) */
  cols: number[];
  /** row heights (EMU); text may make a row taller when drawn */
  rows: number[];
  cells: TableCell[][];
  firstRow: boolean;
  bandRow: boolean;
  styleId: string | null;
}

// ── small XML helpers ─────────────────────────────

const kids = (el: Element | null | undefined, local?: string): Element[] => (el ? Array.from(el.children).filter((c) => !local || c.localName === local) : []);
const kid = (el: Element | null | undefined, local: string): Element | null => kids(el, local)[0] ?? null;
const num = (el: Element | null | undefined, name: string): number | undefined => {
  const v = el?.getAttribute(name);
  if (v == null || v === "") return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
};
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** "RRGGBB" lightened: tint 0.2 = 20% of the color, 80% white (DrawingML a:tint) */
function tint(hex: string, v: number): string {
  const h = hex.replace("#", "");
  const ch = (i: number) => {
    const c = parseInt(h.slice(i, i + 2), 16);
    return Math.round(c + (255 - c) * (1 - v))
      .toString(16)
      .padStart(2, "0");
  };
  return `#${ch(0)}${ch(2)}${ch(4)}`.toUpperCase();
}

// ── table styles (a few built-in ones PowerPoint knows by id) ─────────────────────────────

interface StyleLook {
  /** the theme color the style is built on (null: none, e.g. "스타일 없음") */
  accent: string | null;
  grid: boolean;
}
const STYLES: Record<string, StyleLook> = {
  "{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}": { accent: "accent1", grid: false },
  "{21E4AEA4-8DFA-4A89-87EB-49C32662AFE8}": { accent: "accent2", grid: false },
  "{F5AB1C69-6EDB-4FF4-983F-18BD219EF322}": { accent: "accent3", grid: false },
  "{00A15C55-8517-42AA-B614-E9B94910E393}": { accent: "accent4", grid: false },
  "{7DF18680-E054-41AD-8BC1-D1AEF772440D}": { accent: "accent5", grid: false },
  "{93296810-A885-4BE3-A3E7-6D5BEEA58F35}": { accent: "accent6", grid: false },
  "{073A0DAA-6AF3-43AB-8588-CEC1D06C72B9}": { accent: "dk1", grid: false },
  // 스타일 없음, 눈금 없음 / 스타일 없음, 표 눈금
  "{2D5ABB26-0587-4C30-8999-92F81FD0307C}": { accent: null, grid: false },
  "{5940675A-B579-460E-94D1-54222C63F5DA}": { accent: null, grid: true },
};

// ── reading ─────────────────────────────

/**
 * an a:tbl's details. `color` turns a fill-ish element (solidFill, a run's rPr…) into a CSS color with
 * the slide's theme; `scheme` gives a theme color ("accent1", "lt1", "dk1") as "RRGGBB".
 */
export function readTable(tbl: Element | null, color: (el: Element | null) => string | undefined, scheme: (name: string) => string | undefined): TableInfo {
  const tblPr = kid(tbl, "tblPr");
  const on = (a: string) => tblPr?.getAttribute(a) === "1" || tblPr?.getAttribute(a) === "true";
  const styleId = kid(tblPr, "tableStyleId")?.textContent?.trim() || null;
  // no style id: the deck's default, which is Medium Style 2 - Accent 1 in PowerPoint's own decks
  const look = STYLES[(styleId ?? DEFAULT_TABLE_STYLE).toUpperCase()] ?? STYLES[DEFAULT_TABLE_STYLE];
  const firstRow = on("firstRow");
  const bandRow = on("bandRow");
  const firstCol = on("firstCol");
  const lastRow = on("lastRow");
  const cols = kids(kid(tbl, "tblGrid"), "gridCol").map((g) => num(g, "w") ?? 0);
  const trs = kids(tbl, "tr");
  const rows = trs.map((tr) => num(tr, "h") ?? ROW_H);
  const hex = (name: string, fb: string) => `#${(scheme(name) ?? fb).toUpperCase()}`;
  const dark = hex("dk1", "000000");
  const light = hex("lt1", "FFFFFF");
  const accent = look.accent ? hex(look.accent, look.accent === "dk1" ? "000000" : "4472C4") : null;
  const lineOf = (ln: Element | null): CellLine | null | undefined => {
    if (!ln) return undefined;
    if (kid(ln, "noFill")) return null;
    const c = color(kid(ln, "solidFill"));
    return c ? { color: c, width: num(ln, "w") ?? 12700 } : undefined;
  };
  const cells = trs.map((tr, r) => {
    const tcs = kids(tr, "tc");
    while (tcs.length < cols.length) tcs.push(null as unknown as Element);
    return tcs.map((tc, c) => {
      const tcPr = kid(tc, "tcPr");
      // the style's part for this cell
      const head = (firstRow && r === 0) || (lastRow && r === trs.length - 1) || (firstCol && c === 0);
      const dataRow = r - (firstRow ? 1 : 0);
      const band1 = bandRow && dataRow % 2 === 0;
      const styleFill = accent ? (head ? accent : tint(accent, band1 ? 0.4 : 0.2)) : null;
      const styleText = accent && head ? light : dark;
      const styleLine: CellLine | null = accent ? { color: light, width: 12700 } : look.grid ? { color: dark, width: 12700 } : null;
      // the cell's own
      let fill: string | null = styleFill;
      if (kid(tcPr, "noFill")) fill = null;
      else {
        const own = color(kid(tcPr, "solidFill")) ?? color(kid(kid(tcPr, "gradFill"), "gsLst")?.firstElementChild ?? null);
        if (own) fill = own;
      }
      const ps = kids(kid(tc, "txBody"), "p");
      const r0 = ps.flatMap((p) => kids(p, "r"))[0];
      const rPr = kid(r0, "rPr") ?? kid(ps[0], "endParaRPr");
      const algn = kid(ps[0], "pPr")?.getAttribute("algn");
      const anchor = tcPr?.getAttribute("anchor");
      const b = rPr?.getAttribute("b");
      const side = (k: string) => {
        const v = lineOf(kid(tcPr, k));
        return v === undefined ? styleLine : v;
      };
      return {
        text: ps.map(plainOf).join("\n"),
        fill,
        color: color(kid(rPr, "solidFill")) ?? styleText,
        size: (num(rPr, "sz") ?? DEFAULT_SIZE * 100) / 100,
        bold: b != null ? b === "1" || b === "true" : !!(accent && head),
        italic: rPr?.getAttribute("i") === "1",
        align: (["l", "ctr", "r", "just"].includes(algn ?? "") ? algn : "l") as TableCell["align"],
        anchor: anchor === "ctr" ? "ctr" : anchor === "b" ? "b" : "t",
        margin: [num(tcPr, "marL") ?? 91440, num(tcPr, "marT") ?? 45720, num(tcPr, "marR") ?? 91440, num(tcPr, "marB") ?? 45720],
        border: { l: side("lnL"), r: side("lnR"), t: side("lnT"), b: side("lnB") },
        gridSpan: Math.max(1, num(tc, "gridSpan") ?? 1),
        rowSpan: Math.max(1, num(tc, "rowSpan") ?? 1),
        hMerge: tc?.getAttribute("hMerge") === "1" || tc?.getAttribute("hMerge") === "true",
        vMerge: tc?.getAttribute("vMerge") === "1" || tc?.getAttribute("vMerge") === "true",
      } satisfies TableCell;
    });
  });
  return { cols, rows, cells, firstRow, bandRow, styleId };
}

function plainOf(p: Element): string {
  return kids(p)
    .map((k) => (k.localName === "br" ? "\n" : k.localName === "r" || k.localName === "fld" ? kid(k, "t")?.textContent ?? "" : ""))
    .join("");
}

/** the cell that draws at (r, c): itself, or the merge's top-left cell when (r, c) is covered */
export function anchorCell(info: TableInfo, r: number, c: number): { r: number; c: number } {
  let rr = r;
  let cc = c;
  while (cc > 0 && info.cells[rr]?.[cc]?.hMerge) cc--;
  while (rr > 0 && info.cells[rr]?.[cc]?.vMerge) rr--;
  return { r: rr, c: cc };
}

/** the next (or, back, the previous) cell Tab goes to, skipping covered cells; null past the end */
export function nextCell(info: TableInfo, r: number, c: number, back = false): { r: number; c: number } | null {
  const R = info.cells.length;
  const C = info.cols.length;
  let i = r * C + c;
  for (;;) {
    i += back ? -1 : 1;
    if (i < 0 || i >= R * C) return null;
    const rr = Math.floor(i / C);
    const cc = i % C;
    const cell = info.cells[rr]?.[cc];
    if (cell && !cell.hMerge && !cell.vMerge) return { r: rr, c: cc };
  }
}

// ── editing ─────────────────────────────

function frameOf(doc: XMLDocument, id: number): { frame: Element; tbl: Element } {
  for (const pr of Array.from(doc.getElementsByTagNameNS(NS_P, "cNvPr"))) {
    if (num(pr, "id") !== id) continue;
    const frame = pr.parentElement?.parentElement;
    const tbl = frame?.localName === "graphicFrame" ? kid(kid(kid(frame, "graphic"), "graphicData"), "tbl") : null;
    if (frame && tbl) return { frame, tbl };
  }
  throw new Error("표를 찾지 못했어요");
}

const el = (doc: XMLDocument, ns: string, qname: string, attrs: Record<string, string | number> = {}): Element => {
  const e = doc.createElementNS(ns, qname);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
};

/** an empty a:tc; `like` (a neighbour) lends its cell look (tcPr) and its first letter look */
function newCell(doc: XMLDocument, like?: Element | null): Element {
  const tc = el(doc, NS_A, "a:tc");
  const body = el(doc, NS_A, "a:txBody");
  body.append(el(doc, NS_A, "a:bodyPr"), el(doc, NS_A, "a:lstStyle"));
  const p = el(doc, NS_A, "a:p");
  const likeP = kids(kid(like, "txBody"), "p")[0];
  const pPr = kid(likeP, "pPr");
  if (pPr) p.appendChild(pPr.cloneNode(true));
  const rPr = kid(kids(likeP, "r")[0], "rPr") ?? kid(likeP, "endParaRPr");
  const end = el(doc, NS_A, "a:endParaRPr", { lang: "ko-KR" });
  if (rPr) {
    for (const a of Array.from(rPr.attributes)) end.setAttribute(a.name, a.value);
    for (const ch of Array.from(rPr.childNodes)) end.appendChild(ch.cloneNode(true));
  }
  p.appendChild(end);
  body.appendChild(p);
  tc.appendChild(body);
  const tcPr = kid(like, "tcPr");
  tc.appendChild(tcPr ? tcPr.cloneNode(true) : el(doc, NS_A, "a:tcPr"));
  return tc;
}

function setFrameSize(frame: Element, tbl: Element) {
  const ext = kid(kid(frame, "xfrm"), "ext");
  if (!ext) return;
  const w = kids(kid(tbl, "tblGrid"), "gridCol").reduce((a, g) => a + (num(g, "w") ?? 0), 0);
  const h = kids(tbl, "tr").reduce((a, tr) => a + (num(tr, "h") ?? ROW_H), 0);
  ext.setAttribute("cx", String(Math.round(w)));
  ext.setAttribute("cy", String(Math.round(h)));
}

/** the XML of a new rows × cols table (the frame, its grid, empty cells, PowerPoint's default look) */
export function tableXml(id: number, rows: number, cols: number, box: { x: number; y: number; w: number }): string {
  const colW = Math.round(box.w / cols);
  const cell = `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="ko-KR" dirty="0"/></a:p></a:txBody><a:tcPr/></a:tc>`;
  const tr = `<a:tr h="${ROW_H}">${cell.repeat(cols)}</a:tr>`;
  return (
    `<p:graphicFrame xmlns:p="${NS_P}" xmlns:a="${NS_A}"><p:nvGraphicFramePr><p:cNvPr id="${id}" name="${esc(`표 ${id}`)}"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>` +
    `<p:xfrm><a:off x="${Math.round(box.x)}" y="${Math.round(box.y)}"/><a:ext cx="${colW * cols}" cy="${ROW_H * rows}"/></p:xfrm>` +
    `<a:graphic><a:graphicData uri="${TABLE_URI}"><a:tbl><a:tblPr firstRow="1" bandRow="1"><a:tableStyleId>${DEFAULT_TABLE_STYLE}</a:tableStyleId></a:tblPr>` +
    `<a:tblGrid>${`<a:gridCol w="${colW}"/>`.repeat(cols)}</a:tblGrid>${tr.repeat(rows)}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`
  );
}

/**
 * a new rows × cols table on a slide, two-thirds of the slide wide and centred (or at `at`, its top
 * left); returns its id. Rows and columns are kept to 1…100.
 */
export function insertTable(deck: Deck, slide: number, rows: number, cols: number, at?: { x: number; y: number }): number {
  const R = Math.max(1, Math.min(100, Math.round(rows)));
  const C = Math.max(1, Math.min(100, Math.round(cols)));
  const w = Math.round((deck.width * 2) / 3);
  const h = ROW_H * R;
  const x = at?.x ?? Math.round((deck.width - w) / 2);
  const y = at?.y ?? Math.max(0, Math.round((deck.height - h) / 2));
  let id = 0;
  deck._editSlide(slide, (doc) => {
    const tree = kid(kid(doc.documentElement, "cSld"), "spTree");
    if (!tree) throw new Error("슬라이드 구조가 이상해요");
    id = Math.max(1, ...Array.from(tree.getElementsByTagNameNS(NS_P, "cNvPr")).map((e) => num(e, "id") ?? 0)) + 1;
    const frame = doc.importNode(new DOMParser().parseFromString(tableXml(id, R, C, { x, y, w }), "application/xml").documentElement, true);
    tree.insertBefore(frame, kid(tree, "extLst"));
  });
  return id;
}

/** replaces one cell's text (a paragraph per line), keeping its letter look */
export function setCellText(deck: Deck, slide: number, id: number, r: number, c: number, text: string) {
  deck._editSlide(slide, (doc) => {
    const { tbl } = frameOf(doc, id);
    const tc = kids(kids(tbl, "tr")[r], "tc")[c];
    if (!tc) throw new Error("그 칸이 없어요");
    let body = kid(tc, "txBody");
    if (!body) {
      body = el(doc, NS_A, "a:txBody");
      body.append(el(doc, NS_A, "a:bodyPr"), el(doc, NS_A, "a:lstStyle"));
      tc.insertBefore(body, tc.firstChild);
    }
    const ps = kids(body, "p");
    const pPr = kid(ps[0], "pPr");
    const rPr = kid(ps.flatMap((p) => kids(p, "r"))[0], "rPr") ?? kid(ps[0], "endParaRPr");
    for (const p of ps) p.remove();
    const copy = (qname: string) => {
      const out = el(doc, NS_A, qname);
      if (rPr) {
        for (const a of Array.from(rPr.attributes)) if (a.name !== "dirty") out.setAttribute(a.name, a.value);
        for (const ch of Array.from(rPr.childNodes)) out.appendChild(ch.cloneNode(true));
      }
      return out;
    };
    for (const line of text.split("\n")) {
      const p = el(doc, NS_A, "a:p");
      if (pPr) p.appendChild(pPr.cloneNode(true));
      if (line) {
        const run = el(doc, NS_A, "a:r");
        const rp = copy("a:rPr");
        if (!rp.getAttribute("lang")) rp.setAttribute("lang", /[가-힣]/.test(line) ? "ko-KR" : "en-US");
        const t = el(doc, NS_A, "a:t");
        t.textContent = line;
        run.append(rp, t);
        p.appendChild(run);
      } else {
        const end = copy("a:endParaRPr");
        if (!end.getAttribute("lang")) end.setAttribute("lang", "ko-KR");
        p.appendChild(end);
      }
      body.appendChild(p);
    }
  });
}

const isOn = (e: Element | undefined | null, a: string) => e?.getAttribute(a) === "1" || e?.getAttribute(a) === "true";

/** a new row above (`below` false) or below row r: same height and cell look as row r; merges across it grow */
export function insertRow(deck: Deck, slide: number, id: number, r: number, below: boolean) {
  deck._editSlide(slide, (doc) => {
    const { frame, tbl } = frameOf(doc, id);
    const trs = kids(tbl, "tr");
    const ref = trs[r];
    if (!ref) throw new Error("그 행이 없어요");
    const at = below ? r + 1 : r;
    const tr = el(doc, NS_A, "a:tr", { h: ref.getAttribute("h") ?? ROW_H });
    kids(ref, "tc").forEach((tc, c) => {
      const cell = newCell(doc, tc);
      // inside a vertical merge (not at its edge): the new cell joins it
      const after = kids(trs[at], "tc")[c];
      if (at > 0 && at < trs.length && isOn(after, "vMerge")) {
        cell.setAttribute("vMerge", "1");
        for (let k = at - 1; k >= 0; k--) {
          const up = kids(trs[k], "tc")[c];
          if (up && !isOn(up, "vMerge")) {
            up.setAttribute("rowSpan", String((num(up, "rowSpan") ?? 1) + 1));
            break;
          }
        }
      }
      if (isOn(tc, "hMerge")) cell.setAttribute("hMerge", "1");
      const span = num(tc, "gridSpan");
      if (span && span > 1) cell.setAttribute("gridSpan", String(span));
      tr.appendChild(cell);
    });
    tbl.insertBefore(tr, trs[at] ?? kid(tbl, "extLst"));
    setFrameSize(frame, tbl);
  });
}

/** deletes row r (not the last one left); merges it was part of shrink */
export function deleteRow(deck: Deck, slide: number, id: number, r: number) {
  deck._editSlide(slide, (doc) => {
    const { frame, tbl } = frameOf(doc, id);
    const trs = kids(tbl, "tr");
    if (trs.length <= 1) throw new Error("마지막 행은 지울 수 없어요 (표를 지우려면 표를 고르고 Delete)");
    const tr = trs[r];
    if (!tr) throw new Error("그 행이 없어요");
    kids(tr, "tc").forEach((tc, c) => {
      const span = num(tc, "rowSpan") ?? 1;
      if (!isOn(tc, "vMerge") && span > 1) {
        // the merge's top cell goes: the cell below takes over its text and the rest of the span
        const below = kids(trs[r + 1], "tc")[c];
        if (below) {
          below.removeAttribute("vMerge");
          if (span - 1 > 1) below.setAttribute("rowSpan", String(span - 1));
          const body = kid(tc, "txBody");
          const old = kid(below, "txBody");
          if (body && old) below.replaceChild(body.cloneNode(true), old);
        }
      } else if (isOn(tc, "vMerge")) {
        for (let k = r - 1; k >= 0; k--) {
          const up = kids(trs[k], "tc")[c];
          if (up && !isOn(up, "vMerge")) {
            const s = (num(up, "rowSpan") ?? 1) - 1;
            if (s > 1) up.setAttribute("rowSpan", String(s));
            else up.removeAttribute("rowSpan");
            break;
          }
        }
      }
    });
    tr.remove();
    setFrameSize(frame, tbl);
  });
}

/** keeps the table's width: the columns are scaled so their sum stays `total` */
function fitCols(grid: Element, total: number) {
  const cols = kids(grid, "gridCol");
  const sum = cols.reduce((a, g) => a + (num(g, "w") ?? 0), 0) || 1;
  let left = Math.round(total);
  cols.forEach((g, i) => {
    const w = i === cols.length - 1 ? left : Math.round(((num(g, "w") ?? 0) * total) / sum);
    left -= w;
    g.setAttribute("w", String(Math.max(1, w)));
  });
}

/** a new column left (`right` false) or right of column c; the table keeps its width (columns share it again) */
export function insertCol(deck: Deck, slide: number, id: number, c: number, right: boolean) {
  deck._editSlide(slide, (doc) => {
    const { frame, tbl } = frameOf(doc, id);
    const grid = kid(tbl, "tblGrid");
    const gcs = kids(grid, "gridCol");
    const ref = gcs[c];
    if (!grid || !ref) throw new Error("그 열이 없어요");
    const total = gcs.reduce((a, g) => a + (num(g, "w") ?? 0), 0);
    const at = right ? c + 1 : c;
    grid.insertBefore(el(doc, NS_A, "a:gridCol", { w: ref.getAttribute("w") ?? Math.round(total / gcs.length) }), gcs[at] ?? null);
    fitCols(grid, total);
    for (const tr of kids(tbl, "tr")) {
      const tcs = kids(tr, "tc");
      const cell = newCell(doc, tcs[c]);
      const after = tcs[at];
      // inside a horizontal merge (not at its edge): the new cell joins it
      if (at > 0 && at < tcs.length && isOn(after, "hMerge")) {
        cell.setAttribute("hMerge", "1");
        for (let k = at - 1; k >= 0; k--) {
          if (!isOn(tcs[k], "hMerge")) {
            tcs[k].setAttribute("gridSpan", String((num(tcs[k], "gridSpan") ?? 1) + 1));
            break;
          }
        }
      }
      if (isOn(tcs[c], "vMerge")) cell.setAttribute("vMerge", "1");
      const span = num(tcs[c], "rowSpan");
      if (span && span > 1 && !isOn(cell, "hMerge")) cell.setAttribute("rowSpan", String(span));
      tr.insertBefore(cell, after ?? kid(tr, "extLst"));
    }
    setFrameSize(frame, tbl);
  });
}

/** deletes column c (not the last one left); the others share the table's width again */
export function deleteCol(deck: Deck, slide: number, id: number, c: number) {
  deck._editSlide(slide, (doc) => {
    const { frame, tbl } = frameOf(doc, id);
    const grid = kid(tbl, "tblGrid");
    const gcs = kids(grid, "gridCol");
    if (gcs.length <= 1) throw new Error("마지막 열은 지울 수 없어요 (표를 지우려면 표를 고르고 Delete)");
    if (!grid || !gcs[c]) throw new Error("그 열이 없어요");
    const total = gcs.reduce((a, g) => a + (num(g, "w") ?? 0), 0);
    for (const tr of kids(tbl, "tr")) {
      const tcs = kids(tr, "tc");
      const tc = tcs[c];
      if (!tc) continue;
      const span = num(tc, "gridSpan") ?? 1;
      if (!isOn(tc, "hMerge") && span > 1) {
        const next = tcs[c + 1];
        if (next) {
          next.removeAttribute("hMerge");
          if (span - 1 > 1) next.setAttribute("gridSpan", String(span - 1));
          const body = kid(tc, "txBody");
          const old = kid(next, "txBody");
          if (body && old) next.replaceChild(body.cloneNode(true), old);
        }
      } else if (isOn(tc, "hMerge")) {
        for (let k = c - 1; k >= 0; k--) {
          if (!isOn(tcs[k], "hMerge")) {
            const s = (num(tcs[k], "gridSpan") ?? 1) - 1;
            if (s > 1) tcs[k].setAttribute("gridSpan", String(s));
            else tcs[k].removeAttribute("gridSpan");
            break;
          }
        }
      }
      tc.remove();
    }
    gcs[c].remove();
    fitCols(grid, total);
    setFrameSize(frame, tbl);
  });
}
