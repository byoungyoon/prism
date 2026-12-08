// What the AI just changed, outlined on the board for a moment (liveDeck.ts): a glowing outline in the
// AI's color around each new or changed shape, fading out. Never takes a click.
import type { CanvasApi } from "../engines/pptx/DeckCanvas";

export interface LiveMark {
  slide: number;
  ids: number[];
  /** bumps for each copy, so the fade starts again */
  seq: number;
  color: string;
  name: string;
}

/** how long an outline stays (matches the keyframes below) */
export const LIVE_MARK_MS = 1800;

const KEYFRAMES = `@keyframes prism-live-mark{0%{opacity:0;transform:scale(1.04)}12%{opacity:1;transform:scale(1)}70%{opacity:1}100%{opacity:0}}`;

export function LiveMarks({ canvas, mark }: { canvas: CanvasApi; mark: LiveMark | null }) {
  if (!mark) return null;
  const boxes = mark.ids.map((id) => canvas.boxToScreen(mark.slide, id)).filter((r): r is DOMRect => !!r);
  // a new slide with nothing to outline yet: the slide itself
  if (!boxes.length) {
    const f = canvas.boxToScreen(mark.slide, null);
    if (f) boxes.push(f);
  }
  return (
    <>
      <style>{KEYFRAMES}</style>
      {boxes.map((r, i) => (
        <span
          key={`${mark.seq}-${i}`}
          aria-hidden
          data-live-mark
          className="pointer-events-none absolute rounded-[3px]"
          style={{
            left: r.left - 3,
            top: r.top - 3,
            width: r.width + 6,
            height: r.height + 6,
            border: `2px solid ${mark.color}`,
            boxShadow: `0 0 0 3px ${mark.color}33, 0 0 14px ${mark.color}88`,
            animation: `prism-live-mark ${LIVE_MARK_MS}ms ease-out forwards`,
          } as React.CSSProperties}
        />
      ))}
    </>
  );
}
