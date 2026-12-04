// A table drawn on a canvas from its details (tableEdit.ts readTable): cell fills, then the cell
// lines, then the text. Merged cells draw once over the cells they cover, and a row grows when its
// text needs more room (as PowerPoint does). Shared by the board (SlideView), the thumbnails and the
// PDF pages (slideCanvas).
import { FALLBACK_FONTS } from "./model.ts";
import { anchorCell, type TableCell, type TableInfo } from "./tableEdit.ts";

type Ctx = CanvasRenderingContext2D;

const EMU_PT = 12700;
const LINE = 1.2;

const fontOf = (px: number, c: TableCell) => `${c.italic ? "italic " : ""}${c.bold ? 700 : 400} ${Math.max(1, px)}px ${FALLBACK_FONTS}`;

/** a cell's text broken into lines that fit `maxW` px (at spaces; inside a word only when it alone is too wide) */
function wrap(ctx: Ctx, text: string, maxW: number): string[] {
  const out: string[] = [];
  for (const hard of text.split("\n")) {
    let line = "";
    for (const tok of hard.split(/(\s+)/)) {
      if (!tok) continue;
      const next = line + tok;
      if (!line || ctx.measureText(next).width <= maxW + 0.5) {
        line = next;
        continue;
      }
      if (!tok.trim()) {
        out.push(line);
        line = "";
        continue;
      }
      out.push(line.trimEnd());
      line = tok;
      // one word wider than the cell: letter by letter
      while (ctx.measureText(line).width > maxW + 0.5 && line.length > 1) {
        let i = line.length - 1;
        while (i > 1 && ctx.measureText(line.slice(0, i)).width > maxW + 0.5) i--;
        out.push(line.slice(0, i));
        line = line.slice(i);
      }
    }
    out.push(line.trimEnd());
  }
  return out;
}

export interface TableGeom {
  /** column lefts and widths, row tops and heights, in px from the table's top left */
  x: number[];
  w: number[];
  y: number[];
  h: number[];
}

/** the spans of a merge's top-left cell, kept inside the table */
function spanOf(info: TableInfo, r: number, c: number) {
  const cell = info.cells[r][c];
  return { rs: Math.min(cell.rowSpan, info.rows.length - r), cs: Math.min(cell.gridSpan, info.cols.length - c) };
}

/** where every column and row sits (px); with a canvas, rows grow to fit their text */
export function tableGeom(info: TableInfo, k: (n: number) => number, ctx?: Ctx): TableGeom {
  const w = info.cols.map((n) => Math.max(1, k(n)));
  const h = info.rows.map((n) => Math.max(1, k(n)));
  const x: number[] = [];
  w.reduce((a, v, i) => ((x[i] = a), a + v), 0);
  if (ctx) {
    info.cells.forEach((row, r) =>
      row.forEach((cell, c) => {
        if (cell.hMerge || cell.vMerge || !cell.text || r >= h.length) return;
        const { rs, cs } = spanOf(info, r, c);
        if (rs !== 1) return;
        const px = Math.max(1, k(cell.size * EMU_PT));
        ctx.font = fontOf(px, cell);
        const cw = w.slice(c, c + cs).reduce((a, v) => a + v, 0) - k(cell.margin[0]) - k(cell.margin[2]);
        const need = wrap(ctx, cell.text, Math.max(1, cw)).length * px * LINE + k(cell.margin[1]) + k(cell.margin[3]);
        h[r] = Math.max(h[r], need);
      }),
    );
  }
  const y: number[] = [];
  h.reduce((a, v, i) => ((y[i] = a), a + v), 0);
  return { x, w, y, h };
}

/** a cell's rectangle (px), merges included */
export function cellRect(info: TableInfo, g: TableGeom, r: number, c: number) {
  const { rs, cs } = spanOf(info, r, c);
  return { x: g.x[c], y: g.y[r], w: g.w.slice(c, c + cs).reduce((a, v) => a + v, 0), h: g.h.slice(r, r + rs).reduce((a, v) => a + v, 0) };
}

/** the cell under a point (px from the table's top left); covered cells answer with their merge's cell */
export function cellAt(info: TableInfo, g: TableGeom, px: number, py: number): { r: number; c: number } | null {
  const c = g.x.findIndex((x, i) => px >= x && px < x + g.w[i]);
  const r = g.y.findIndex((y, i) => py >= y && py < y + g.h[i]);
  return c < 0 || r < 0 ? null : anchorCell(info, r, c);
}

/** paints a table with its top left at (0, 0) of the context; `k` turns EMU into px */
export function drawTable(ctx: Ctx, info: TableInfo, k: (n: number) => number) {
  if (!info.cols.length || !info.rows.length) return;
  const g = tableGeom(info, k, ctx);
  const anchors: { r: number; c: number; cell: TableCell; rect: ReturnType<typeof cellRect> }[] = [];
  info.cells.forEach((row, r) =>
    row.forEach((cell, c) => {
      if (cell.hMerge || cell.vMerge || r >= info.rows.length || c >= info.cols.length) return;
      anchors.push({ r, c, cell, rect: cellRect(info, g, r, c) });
    }),
  );
  // fills
  for (const { cell, rect } of anchors) {
    if (!cell.fill) continue;
    ctx.fillStyle = "#fff";
    ctx.fillStyle = cell.fill;
    ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
  }
  // lines (each on the cell's own edge; a neighbour's line over the same edge draws the same)
  ctx.lineCap = "square";
  for (const { cell, rect } of anchors) {
    const edges = [
      [cell.border.t, rect.x, rect.y, rect.x + rect.w, rect.y],
      [cell.border.b, rect.x, rect.y + rect.h, rect.x + rect.w, rect.y + rect.h],
      [cell.border.l, rect.x, rect.y, rect.x, rect.y + rect.h],
      [cell.border.r, rect.x + rect.w, rect.y, rect.x + rect.w, rect.y + rect.h],
    ] as const;
    for (const [ln, x0, y0, x1, y1] of edges) {
      if (!ln) continue;
      ctx.strokeStyle = "#000";
      ctx.strokeStyle = ln.color;
      ctx.lineWidth = Math.max(1, k(ln.width));
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
    }
  }
  // text
  ctx.textBaseline = "middle";
  for (const { cell, rect } of anchors) {
    if (!cell.text) continue;
    const px = Math.max(1, k(cell.size * EMU_PT));
    const [ml, mt, mr, mb] = cell.margin.map((m) => k(m));
    const box = { x: rect.x + ml, y: rect.y + mt, w: Math.max(1, rect.w - ml - mr), h: Math.max(1, rect.h - mt - mb) };
    ctx.font = fontOf(px, cell);
    const lines = wrap(ctx, cell.text, box.w);
    const total = lines.length * px * LINE;
    let y = box.y + (cell.anchor === "ctr" ? (box.h - total) / 2 : cell.anchor === "b" ? box.h - total : 0);
    ctx.save();
    ctx.beginPath();
    ctx.rect(rect.x, rect.y, rect.w, rect.h);
    ctx.clip();
    ctx.fillStyle = "#000";
    ctx.fillStyle = cell.color;
    for (const line of lines) {
      const lw = ctx.measureText(line).width;
      const x = box.x + (cell.align === "ctr" ? (box.w - lw) / 2 : cell.align === "r" ? box.w - lw : 0);
      ctx.fillText(line, x, y + (px * LINE) / 2);
      y += px * LINE;
    }
    ctx.restore();
  }
}
