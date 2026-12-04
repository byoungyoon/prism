// A slide painted on a <canvas> straight from the model, following SlideView's rules (same boxes,
// fills, borders, text sizes and fallback fonts). The PDF export turns each painted slide into a page
// picture, so 한글 shows exactly as the system fonts draw it, with no font to embed.
import { EMU_PT, FALLBACK_FONTS, type Deck, type Shape, type Slide } from "./model";
import { isPlainGeom, presetGeometry, SHADE, tracePath } from "./presetShapes";
import { buildPdf, type PdfPage } from "./pdf";
import { arrowHead, dashArray, shadowOffset } from "./shapeStyle";
import { drawTable } from "./tableDraw";

type Ctx = CanvasRenderingContext2D;

const EMU_PER_PT = 12700;
/** the long side of each page picture, in pixels */
const PAGE_PX = 2000;
const JPEG_QUALITY = 0.92;

// ── pictures ──────────────────────────────────────

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((done) => {
    const img = new Image();
    img.onload = () => done(img);
    img.onerror = () => done(null);
    img.src = src;
  });
}

function imagesOf(slides: Slide[]): string[] {
  const out = new Set<string>();
  const walk = (s: Shape) => {
    if (s.kind === "pic" && s.image) out.add(s.image);
    s.children.forEach(walk);
  };
  for (const sl of slides) {
    if (sl.backgroundImage) out.add(sl.backgroundImage);
    sl.shapes.forEach(walk);
  }
  return [...out];
}

// ── fonts ─────────────────────────────────────────

const fontOf = (px: number, family: string, bold = false, italic = false) => `${italic ? "italic " : ""}${bold ? 700 : 400} ${Math.max(1, px)}px ${family || FALLBACK_FONTS}`;

/** web fonts (Pretendard comes in pieces by character range) are fetched for the text in the slides
 *  before anything is drawn; a canvas would otherwise fall back silently */
async function loadFonts(slides: Slide[]) {
  if (typeof document === "undefined" || !document.fonts) return;
  const want = new Map<string, string>();
  const add = (font: string, text: string) => want.set(font, (want.get(font) ?? "") + text);
  const walk = (s: Shape) => {
    for (const p of s.paras) for (const r of p.runs) add(fontOf(16, r.font, r.bold, r.italic), r.text);
    if (s.table) add(fontOf(16, FALLBACK_FONTS), s.table.flat().join(""));
    add(fontOf(16, FALLBACK_FONTS), "그림차트입력0123456789");
    s.children.forEach(walk);
  };
  slides.forEach((sl) => sl.shapes.forEach(walk));
  await Promise.all(
    [...want].map(([font, text]) => {
      const uniq = [...new Set(text)].join("") || "가";
      return document.fonts.load(font, uniq).catch(() => []);
    }),
  );
  await document.fonts.ready;
}

// ── text ──────────────────────────────────────────

interface Piece {
  text: string;
  font: string;
  px: number;
  color: string;
  underline: boolean;
  strike: boolean;
  w: number;
}
interface Line {
  pieces: Piece[];
  w: number;
  h: number;
  /** the biggest letter in the line (px) */
  px: number;
  indent: number;
  align: string;
  /** extra room above the letters from line spacing (px) */
  lead: number;
}

/** paragraphs laid into lines inside maxW: breaks at spaces (keep-all), and inside a word only when
 *  the word alone is wider than the box (overflow-wrap: anywhere) */
function layoutParas(ctx: Ctx, paras: Shape["paras"], k: (n: number) => number, maxW: number): Line[] {
  const lines: Line[] = [];
  for (const p of paras) {
    const indent = p.level ? k(p.level * 457200) : 0;
    const width = Math.max(1, maxW - indent);
    const firstPx = Math.max(1, k((p.runs[0]?.size ?? 18) * EMU_PT));
    // line spacing: a multiple of single (1.2 × the letters) or a fixed height in points
    const mult = p.lineSpacing && p.lineSpacing > 0 ? p.lineSpacing : 1;
    const fixed = p.lineSpacingPt ? Math.max(1, k(p.lineSpacingPt * EMU_PT)) : 0;
    const heightOf = (px: number) => (fixed ? Math.max(fixed, 1) : px * 1.2 * mult);
    const minH = heightOf(firstPx);
    const leadOf = (px: number, h: number) => Math.max(0, h - px * 1.2);
    const mk = (): Line => ({ pieces: [], w: 0, h: minH, px: firstPx, indent, align: p.align, lead: leadOf(firstPx, minH) });
    let line = mk();
    const close = () => {
      // trailing spaces don't count for the width (so centring stays true)
      while (line.pieces.length && !line.pieces[line.pieces.length - 1].text.trim()) {
        line.w -= line.pieces.pop()!.w;
      }
      lines.push(line);
      line = mk();
    };
    const place = (piece: Omit<Piece, "w">) => {
      ctx.font = piece.font;
      const w = ctx.measureText(piece.text).width;
      const space = !piece.text.trim();
      if (space && !line.pieces.length) return; // no space at a wrapped line's start
      if (!space && line.pieces.length && line.w + w > width + 0.5) close();
      if (!space && w > width + 0.5) {
        // one word wider than the box: broken letter by letter
        for (const ch of piece.text) {
          const cw = ctx.measureText(ch).width;
          if (line.pieces.length && line.w + cw > width + 0.5) close();
          addPiece({ ...piece, text: ch, w: cw });
        }
        return;
      }
      addPiece({ ...piece, w });
    };
    const addPiece = (pc: Piece) => {
      line.pieces.push(pc);
      line.w += pc.w;
      line.px = line.pieces.length === 1 ? pc.px : Math.max(line.px, pc.px);
      line.h = fixed ? minH : Math.max(minH, heightOf(line.px));
      line.lead = leadOf(line.px, line.h);
    };
    const runs = p.runs.slice();
    if (p.bullet && runs.some((r) => r.text)) {
      const r0 = runs[0];
      runs.unshift({ ...r0, text: `${p.bullet} `, bold: false, italic: false, underline: false, strike: false, font: r0.font });
    }
    for (const r of runs) {
      const px = Math.max(1, k(r.size * EMU_PT));
      const font = fontOf(px, r.font, r.bold, r.italic);
      const hard = r.text.split("\n");
      hard.forEach((part, i) => {
        if (i > 0) {
          lines.push(line);
          line = mk();
        }
        for (const tok of part.split(/(\s+)/)) if (tok) place({ text: tok, font, px, color: r.color, underline: r.underline, strike: !!r.strike });
      });
    }
    // keep a line even when the paragraph is empty (it still takes its height)
    lines.push(line);
  }
  return lines;
}

function drawLines(ctx: Ctx, lines: Line[], box: { x: number; y: number; w: number; h: number }, anchor: Shape["anchor"]) {
  const total = lines.reduce((a, l) => a + l.h, 0);
  let y = box.y + (anchor === "ctr" ? (box.h - total) / 2 : anchor === "b" ? box.h - total : 0);
  ctx.textBaseline = "alphabetic";
  for (const l of lines) {
    const room = box.w - l.indent;
    let x = box.x + l.indent + (l.align === "ctr" ? (room - l.w) / 2 : l.align === "r" ? room - l.w : 0);
    for (const pc of l.pieces) {
      ctx.font = pc.font;
      const m = ctx.measureText(pc.text);
      const asc = m.fontBoundingBoxAscent || pc.px * 0.93;
      const desc = m.fontBoundingBoxDescent || pc.px * 0.24;
      // CSS line-height 1.2: the letters sit in the middle of the line box, all on one baseline
      const lineAsc = (l.px / pc.px) * asc;
      const lineDesc = (l.px / pc.px) * desc;
      const base = y + l.lead + (l.h - l.lead - (lineAsc + lineDesc)) / 2 + lineAsc;
      ctx.fillStyle = "#000";
      ctx.fillStyle = pc.color;
      ctx.fillText(pc.text, x, base);
      if (pc.underline) ctx.fillRect(x, base + pc.px * 0.1, pc.w, Math.max(1, pc.px / 14));
      if (pc.strike) ctx.fillRect(x, base - pc.px * 0.3, pc.w, Math.max(1, pc.px / 14));
      x += pc.w;
    }
    y += l.h;
  }
}

// ── shapes ────────────────────────────────────────

function outline(ctx: Ctx, geom: string, x: number, y: number, w: number, h: number) {
  ctx.beginPath();
  if (geom === "ellipse") ctx.ellipse(x + w / 2, y + h / 2, Math.max(0, w / 2), Math.max(0, h / 2), 0, 0, Math.PI * 2);
  else ctx.rect(x, y, w, h);
}

/** the shape's shadow (shapeStyle) for the next thing painted; offsets are in device pixels, so
 *  rotation doesn't turn it (rotWithShape="0") */
function shadowOn(ctx: Ctx, s: Shape, k: (n: number) => number) {
  if (!s.shadow) return;
  const { dx, dy } = shadowOffset(s.shadow);
  const t = ctx.getTransform();
  // the canvas may be scaled (screen pixel ratio): shadows aren't, so scale them by hand
  const sc = Math.hypot(t.a, t.b) || 1;
  ctx.shadowColor = s.shadow.color;
  ctx.shadowBlur = k(s.shadow.blur) * sc;
  ctx.shadowOffsetX = k(dx) * sc;
  ctx.shadowOffsetY = k(dy) * sc;
}
function shadowOff(ctx: Ctx) {
  ctx.shadowColor = "transparent";
  ctx.shadowBlur = ctx.shadowOffsetX = ctx.shadowOffsetY = 0;
}

/** the line's color, width and dash on the context */
function lineOn(ctx: Ctx, line: NonNullable<Shape["line"]>, lw: number) {
  ctx.strokeStyle = "#000";
  ctx.strokeStyle = line.color;
  ctx.lineWidth = lw;
  ctx.setLineDash(dashArray(line.dash, lw));
}

/** a preset shape (presetShapes): each path filled (with its shade) and stroked as PowerPoint does */
function drawPreset(ctx: Ctx, s: Shape, w: number, h: number, lw: number, k: (n: number) => number) {
  // the shadow falls under the first thing painted (the fill, or the line when there is none)
  let shadow = !!s.shadow;
  for (const p of presetGeometry(s.geom, w, h, s.adj)) {
    ctx.beginPath();
    tracePath(ctx, p.cmds);
    if (s.fill && p.fill !== "none") {
      if (shadow) shadowOn(ctx, s, k);
      ctx.fillStyle = "#fff";
      ctx.fillStyle = s.fill;
      ctx.fill("evenodd");
      shadowOff(ctx);
      shadow = false;
      const shade = SHADE[p.fill];
      if (shade) {
        ctx.fillStyle = shade;
        ctx.fill("evenodd");
      }
    }
    if (s.line && p.stroke) {
      if (shadow) shadowOn(ctx, s, k);
      lineOn(ctx, s.line, lw);
      ctx.lineJoin = "round";
      ctx.stroke();
      ctx.setLineDash([]);
      shadowOff(ctx);
      shadow = false;
    }
  }
}

/** a straight line (connector) from (0,0) to (w,h), its arrow ends drawn over the tips */
function drawLine(ctx: Ctx, s: Shape, w: number, h: number, k: (n: number) => number) {
  const line = s.line;
  if (!line) return;
  const lw = Math.max(1, k(line.width));
  const ang = Math.atan2(h, w);
  const len = Math.hypot(w, h) || 1;
  const head = arrowHead(line.head ?? "none", 0, 0, ang + Math.PI, lw);
  const tail = arrowHead(line.tail ?? "none", w, h, ang, lw);
  // the line stops short of a filled head so its square end doesn't poke out
  const a = Math.min(len / 2, head?.back ?? 0);
  const b = Math.min(len / 2, tail?.back ?? 0);
  shadowOn(ctx, s, k);
  lineOn(ctx, line, lw);
  ctx.beginPath();
  ctx.moveTo((w * a) / len, (h * a) / len);
  ctx.lineTo(w - (w * b) / len, h - (h * b) / len);
  ctx.stroke();
  ctx.setLineDash([]);
  for (const end of [head, tail]) {
    if (!end) continue;
    ctx.beginPath();
    tracePath(ctx, end.cmds);
    if (end.filled) {
      ctx.fillStyle = line.color;
      ctx.fill();
    } else {
      ctx.lineJoin = "miter";
      ctx.stroke();
    }
  }
  shadowOff(ctx);
}

function label(ctx: Ctx, text: string, w: number, h: number, px: number) {
  ctx.font = fontOf(px, FALLBACK_FONTS);
  ctx.fillStyle = "#6b7480";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, w / 2, h / 2);
  ctx.textAlign = "left";
}

function drawShape(ctx: Ctx, s: Shape, k: (n: number) => number, imgs: Map<string, HTMLImageElement | null>, labelPx: number) {
  const x = k(s.x);
  const y = k(s.y);
  const w = Math.max(1, k(s.w));
  const h = Math.max(1, k(s.h));

  if (s.kind === "group") {
    // members are already in slide coordinates (SlideView turns no group itself either)
    for (const c of s.children) drawShape(ctx, c, k, imgs, labelPx);
    return;
  }

  ctx.save();
  // rotate and flip around the box's centre, as CSS transform does
  ctx.translate(x + w / 2, y + h / 2);
  if (s.rot) ctx.rotate((s.rot * Math.PI) / 180);
  ctx.scale(s.flipH ? -1 : 1, s.flipV ? -1 : 1);
  ctx.translate(-w / 2, -h / 2);

  if (s.kind === "line") {
    drawLine(ctx, s, k(s.w), k(s.h), k);
  } else if (s.kind === "pic") {
    const img = s.image ? imgs.get(s.image) : null;
    if (img) {
      shadowOn(ctx, s, k);
      ctx.drawImage(img, 0, 0, w, h);
      shadowOff(ctx);
    }
    else {
      ctx.fillStyle = "#f0f0f0";
      ctx.fillRect(0, 0, w, h);
      label(ctx, "그림", w, h, labelPx);
    }
  } else if (s.kind === "table" && s.tableInfo) {
    drawTable(ctx, s.tableInfo, k);
  } else if (s.kind === "table" && s.table) {
    const rows = s.table.length;
    const cols = Math.max(1, ...s.table.map((r) => r.length));
    const cw = w / cols;
    const rh = h / Math.max(1, rows);
    const px = Math.max(6, k(12 * EMU_PT));
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, w, h);
    ctx.clip();
    s.table.forEach((row, i) =>
      row.forEach((cell, j) => {
        ctx.fillStyle = i === 0 ? "#dfe6ef" : "#fff";
        ctx.fillRect(j * cw, i * rh, cw, rh);
        ctx.strokeStyle = "#9aa4b2";
        ctx.lineWidth = 1;
        ctx.strokeRect(j * cw + 0.5, i * rh + 0.5, cw - 1, rh - 1);
        const pad = { x: px * 0.4, y: px * 0.2 };
        const para = { runs: [{ text: cell, size: 12, color: "#000", bold: false, italic: false, underline: false, font: FALLBACK_FONTS }], align: "l" as const, level: 0, bullet: null };
        const lines = layoutParas(ctx, [para], k, cw - pad.x * 2);
        drawLines(ctx, lines, { x: j * cw + pad.x, y: i * rh + pad.y, w: cw - pad.x * 2, h: rh - pad.y * 2 }, "t");
      }),
    );
    ctx.restore();
  } else if (s.kind === "chart" || s.kind === "other") {
    ctx.fillStyle = "rgba(154,164,178,0.12)";
    ctx.fillRect(0, 0, w, h);
    ctx.setLineDash([4, 3]);
    ctx.strokeStyle = "#9aa4b2";
    ctx.lineWidth = 1;
    ctx.strokeRect(0.5, 0.5, w - 1, h - 1);
    ctx.setLineDash([]);
    label(ctx, s.kind === "chart" ? "차트" : s.name || "요소", w, h, labelPx);
  } else {
    // text and shapes
    if (s.geom !== "ellipse" && !isPlainGeom(s.geom)) {
      drawPreset(ctx, s, w, h, s.line ? Math.max(1, k(s.line.width)) : 0, k);
    } else if (s.fill) {
      shadowOn(ctx, s, k);
      ctx.fillStyle = "#fff";
      ctx.fillStyle = s.fill;
      outline(ctx, s.geom, 0, 0, w, h);
      ctx.fill();
      shadowOff(ctx);
    }
    if (s.line && (s.geom === "ellipse" || isPlainGeom(s.geom))) {
      // CSS draws the border inside the box (inset shadow)
      const lw = Math.max(1, k(s.line.width));
      if (!s.fill) shadowOn(ctx, s, k);
      lineOn(ctx, s.line, lw);
      outline(ctx, s.geom, lw / 2, lw / 2, w - lw, h - lw);
      ctx.stroke();
      ctx.setLineDash([]);
      shadowOff(ctx);
    }
    const box = { x: k(s.inset[0]), y: k(s.inset[1]), w: w - k(s.inset[0]) - k(s.inset[2]), h: h - k(s.inset[1]) - k(s.inset[3]) };
    if (s.text.trim()) drawLines(ctx, layoutParas(ctx, s.paras, k, box.w), box, s.anchor);
    // an empty placeholder prints nothing (its "… 입력" hint is only for editing)
  }
  ctx.restore();
}

/** one slide painted on a new canvas, its long side PAGE_PX (or `longSide`) pixels */
export async function paintSlide(slide: Slide, longSide = PAGE_PX, imgs?: Map<string, HTMLImageElement | null>): Promise<HTMLCanvasElement> {
  const scale = longSide / Math.max(slide.width, slide.height);
  const cv = document.createElement("canvas");
  cv.width = Math.round(slide.width * scale);
  cv.height = Math.round(slide.height * scale);
  const ctx = cv.getContext("2d");
  if (!ctx) throw new Error("그림판(canvas)을 쓸 수 없어요");
  const pics = imgs ?? new Map(await Promise.all(imagesOf([slide]).map(async (u) => [u, await loadImage(u)] as const)));
  const k = (n: number) => n * scale;
  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(0, 0, cv.width, cv.height);
  ctx.fillStyle = slide.background;
  ctx.fillRect(0, 0, cv.width, cv.height);
  const bg = slide.backgroundImage ? pics.get(slide.backgroundImage) : null;
  if (bg) ctx.drawImage(bg, 0, 0, cv.width, cv.height);
  const labelPx = Math.max(8, k(11 * 9525));
  for (const s of slide.shapes) drawShape(ctx, s, k, pics, labelPx);
  return cv;
}

function canvasJpeg(cv: HTMLCanvasElement): Promise<Uint8Array> {
  return new Promise((done, fail) =>
    cv.toBlob(
      (b) => (b ? b.arrayBuffer().then((a) => done(new Uint8Array(a)), fail) : fail(new Error("페이지 그림을 만들지 못했어요"))),
      "image/jpeg",
      JPEG_QUALITY,
    ),
  );
}

/** the slides a show or a PDF uses: hidden slides are left out (all of them when every one is hidden) */
export function shownSlides(deck: Deck): Slide[] {
  const all = deck.slides();
  const shown = all.filter((s) => !s.hidden);
  return shown.length ? shown : all;
}

/** every shown slide as one PDF page; `onPage` reports progress (done, total) */
export async function deckToPdf(deck: Deck, opts: { title?: string; onPage?: (done: number, total: number) => void } = {}): Promise<Uint8Array> {
  const slides = shownSlides(deck);
  await loadFonts(slides);
  const imgs = new Map(await Promise.all(imagesOf(slides).map(async (u) => [u, await loadImage(u)] as const)));
  const pages: PdfPage[] = [];
  for (const [i, sl] of slides.entries()) {
    const cv = await paintSlide(sl, PAGE_PX, imgs);
    pages.push({ jpeg: await canvasJpeg(cv), px: { w: cv.width, h: cv.height }, pt: { w: sl.width / EMU_PER_PT, h: sl.height / EMU_PER_PT } });
    opts.onPage?.(i + 1, slides.length);
    // let the screen breathe between pages
    await new Promise((r) => setTimeout(r, 0));
  }
  return buildPdf(pages, opts.title);
}
