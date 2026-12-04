// 서식 복사(붓): a shape's look is read once, then written onto other shapes. The look is the fill,
// the line, the effects (shadow), and the text look of the first run (font face, size, color, bold,
// italic, paragraph alignment).
import type { Deck, Para, Shape } from "./model";

export interface PaintFormat {
  /** the fill color, or null for no fill */
  fill: string | null;
  /** the line, or null for no line */
  line: { color: string; width: number } | null;
  /** the effectLst XML (shadow etc.), or null for none */
  effects: string | null;
  /** the text look; null when the source had no text to read */
  text: { font: string | null; size: number; color: string; bold: boolean; italic: boolean; align: Para["align"] } | null;
}

/** what the painter can copy from a shape (only shapes and text boxes have a look to copy) */
export function readFormat(s: Shape): PaintFormat | null {
  if (s.kind !== "shape" && s.kind !== "text") return null;
  const para = s.paras.find((p) => p.runs.length);
  const run = para?.runs[0];
  return {
    fill: s.fill,
    line: s.line,
    effects: s.effects,
    text: run && para ? { font: s.fontFace, size: run.size, color: run.color, bold: run.bold, italic: run.italic, align: para.align } : null,
  };
}

/**
 * writes the look onto the given shapes of one slide, as one undo step. Pictures, groups and tables
 * are skipped. Returns how many shapes changed.
 */
export function applyFormat(deck: Deck, slide: number, ids: number[], fmt: PaintFormat): number {
  const shapes = deck.slides()[slide]?.shapes ?? [];
  const targets = shapes.filter((s) => ids.includes(s.id) && (s.kind === "shape" || s.kind === "text"));
  if (!targets.length) return 0;
  deck.batch(() => {
    for (const t of targets) {
      deck.setFill(slide, t.id, fmt.fill);
      deck.setLine(slide, t.id, fmt.line);
      deck.setEffects(slide, t.id, fmt.effects);
      if (fmt.text && t.textable) {
        deck.setFontFace(slide, t.id, fmt.text.font);
        deck.setTextStyle(slide, t.id, { size: fmt.text.size, color: fmt.text.color, bold: fmt.text.bold, italic: fmt.text.italic, align: fmt.text.align });
      }
    }
  });
  return targets.length;
}
