// Playing a slide transition in the slide show with CSS animations: the slide coming in (and, for
// a push, the one going out) gets an animation style. Pure apart from adding one <style> tag.
import type { CSSProperties } from "react";
import type { Transition, TransitionDir } from "./slideStyle.ts";

const STYLE_ID = "prism-slide-transitions";
const CSS = `
@keyframes prism-tr-fade { from { opacity: 0 } to { opacity: 1 } }
@keyframes prism-tr-in { from { transform: translate(var(--tr-x), var(--tr-y)) } to { transform: translate(0, 0) } }
@keyframes prism-tr-out { from { transform: translate(0, 0) } to { transform: translate(var(--tr-x), var(--tr-y)) } }
@keyframes prism-tr-wipe { from { clip-path: var(--tr-clip) } to { clip-path: inset(0 0 0 0) } }
`;

/** adds the keyframes once */
export function ensureTransitionCss() {
  if (typeof document === "undefined" || document.getElementById(STYLE_ID)) return;
  const el = document.createElement("style");
  el.id = STYLE_ID;
  el.textContent = CSS;
  document.head.appendChild(el);
}

const FLIP: Record<TransitionDir, TransitionDir> = { l: "r", r: "l", u: "d", d: "u" };
/** where a slide moving `dir` starts from (as a translate) */
const FROM: Record<TransitionDir, [string, string]> = { l: ["100%", "0"], r: ["-100%", "0"], u: ["0", "100%"], d: ["0", "-100%"] };
/** the slide still hidden when a wipe moving `dir` starts */
const CLIP: Record<TransitionDir, string> = {
  l: "inset(0 0 0 100%)",
  r: "inset(0 100% 0 0)",
  u: "inset(100% 0 0 0)",
  d: "inset(0 0 100% 0)",
};

export interface TransitionPlay {
  /** style for the slide coming in */
  enter: CSSProperties;
  /** style for the slide going out (drawn under it); null: the old slide isn't needed */
  leave: CSSProperties | null;
  ms: number;
}

/** how to play `t` when arriving at its slide; `back`: going to an earlier slide (direction mirrored). null: no animation */
export function transitionPlay(t: Transition | null, back = false): TransitionPlay | null {
  if (!t || t.kind === "none" || t.kind === "cut") return null;
  const ms = Math.max(100, Math.min(5000, t.ms));
  const dir = back ? FLIP[t.dir] : t.dir;
  const timing = `${ms}ms ease-in-out both`;
  if (t.kind === "push") {
    const [x, y] = FROM[dir];
    const [ox, oy] = FROM[FLIP[dir]];
    return {
      enter: { animation: `prism-tr-in ${timing}`, ["--tr-x" as string]: x, ["--tr-y" as string]: y },
      leave: { animation: `prism-tr-out ${timing}`, ["--tr-x" as string]: ox, ["--tr-y" as string]: oy },
      ms,
    };
  }
  if (t.kind === "wipe") {
    return { enter: { animation: `prism-tr-wipe ${timing}`, ["--tr-clip" as string]: CLIP[dir] }, leave: {}, ms };
  }
  // fade, and effects we don't draw ourselves ("other"): a cross-fade
  return { enter: { animation: `prism-tr-fade ${timing}` }, leave: {}, ms };
}
