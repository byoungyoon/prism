// 서식 복사(붓): a shape's look is read once, then written onto other shapes. The look is the fill and
// the text look of the first run (size, color, bold, italic, paragraph alignment). Line, shadow and
// font are not carried yet: the model has no setter for them (see the T-210 card).
import type { Deck, Para, Shape } from "./model";

export interface PaintFormat {
  /** the fill color, or null for no fill */
  fill: string | null;
  /** the text look; null when the source had no text to read */
  text: { size: number; color: string; bold: boolean; italic: boolean; align: Para["align"] } | null;
}

/** what the painter can copy from a shape (only shapes and text boxes have a look to copy) */
export function readFormat(s: Shape): PaintFormat | null {
  if (s.kind !== "shape" && s.kind !== "text") return null;
  const run = s.paras.find((p) => p.runs.length)?.runs[0];
  const para = s.paras.find((p) => p.runs.length);
  return {
    fill: s.fill,
    text: run && para ? { size: run.size, color: run.color, bold: run.bold, italic: run.italic, align: para.align } : null,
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
      if (fmt.text && t.textable) {
        deck.setTextStyle(slide, t.id, { size: fmt.text.size, color: fmt.text.color, bold: fmt.text.bold, italic: fmt.text.italic, align: fmt.text.align });
      }
    }
  });
  return targets.length;
}
