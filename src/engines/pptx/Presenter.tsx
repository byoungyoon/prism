// The slide show: the deck's slides one at a time over the whole screen (SlideView, scaled to fit).
// → ↓ Space Enter PageDown or a click go on; ← ↑ Backspace PageUp or a right-click go back; Home and
// End jump; Esc (or leaving full screen) ends it. Hidden slides are skipped. It only needs a Deck,
// so it works outside the PPTX mode too.
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { SlideView } from "./SlideView";
import { shownSlides } from "./slideCanvas";
import type { Deck } from "./model";
import { ensureTransitionCss, transitionPlay, type TransitionPlay } from "./transitionPlay";

export interface PresenterProps {
  deck: Deck;
  /** the slide (index in deck.slides()) to start on; a hidden one starts at the next shown one */
  start: number;
  onClose(): void;
}

export function Presenter({ deck, start, onClose }: PresenterProps) {
  const slides = shownSlides(deck);
  const [at, setAt] = useState(() => {
    const i = slides.findIndex((s) => s.index >= start);
    return i >= 0 ? i : 0;
  });
  const [size, setSize] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }));
  const [hint, setHint] = useState(true);
  const root = useRef<HTMLDivElement>(null);
  const closing = useRef(false);

  const close = useCallback(() => {
    if (closing.current) return;
    closing.current = true;
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    onClose();
  }, [onClose]);

  // the slide's transition plays on arrival (the one left behind is drawn under it meanwhile)
  const [fx, setFx] = useState<{ from: number; play: TransitionPlay; key: number } | null>(null);
  const atRef = useRef(at);
  atRef.current = at;
  const moveTo = useCallback(
    (next: number) => {
      const from = atRef.current;
      const to = Math.max(0, Math.min(slides.length - 1, next));
      if (to === from) return;
      const play = transitionPlay(slides[to]?.transition ?? null, to < from);
      setFx(play ? { from, play, key: Date.now() } : null);
      setAt(to);
    },
    [slides],
  );
  const go = useCallback((d: number) => moveTo(atRef.current + d), [moveTo]);
  useEffect(ensureTransitionCss, []);
  useEffect(() => {
    if (!fx) return;
    const t = setTimeout(() => setFx(null), fx.play.ms + 50);
    return () => clearTimeout(t);
  }, [fx]);

  // full screen when the system allows it; otherwise it still covers the whole window
  useEffect(() => {
    const el = root.current;
    el?.focus();
    let entered = false;
    if (el?.requestFullscreen) {
      el.requestFullscreen()
        .then(() => (entered = true))
        .catch(() => undefined);
    }
    const onFs = () => {
      // leaving full screen (Esc handled by the system) ends the show
      if (entered && !document.fullscreenElement) close();
    };
    const onResize = () => setSize({ w: window.innerWidth, h: window.innerHeight });
    document.addEventListener("fullscreenchange", onFs);
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("fullscreenchange", onFs);
      window.removeEventListener("resize", onResize);
    };
  }, [close]);

  // the page counter fades after a moment and comes back with the mouse
  useEffect(() => {
    if (!hint) return;
    const t = setTimeout(() => setHint(false), 2500);
    return () => clearTimeout(t);
  }, [hint, at]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    e.stopPropagation();
    const k = e.key;
    if (k === "Escape") close();
    else if (k === "ArrowRight" || k === "ArrowDown" || k === " " || k === "Enter" || k === "PageDown" || k === "n") go(1);
    else if (k === "ArrowLeft" || k === "ArrowUp" || k === "Backspace" || k === "PageUp" || k === "p") go(-1);
    else if (k === "Home") moveTo(0);
    else if (k === "End") moveTo(slides.length - 1);
    else return;
    e.preventDefault();
  };

  const slide = slides[at];
  if (!slide) return null;
  const scale = Math.min(size.w / slide.width, size.h / slide.height);
  const w = slide.width * scale;
  const h = slide.height * scale;
  const last = at === slides.length - 1;

  return createPortal(
    <div
      ref={root}
      role="dialog"
      aria-label="슬라이드 발표"
      aria-modal="true"
      tabIndex={-1}
      onKeyDown={onKeyDown}
      onClick={() => go(1)}
      onContextMenu={(e) => {
        e.preventDefault();
        go(-1);
      }}
      onMouseMove={() => setHint(true)}
      className="fixed inset-0 z-[1000] flex items-center justify-center outline-none"
      style={{ background: "#000", cursor: hint ? "default" : "none" }}
    >
      <div className="relative overflow-hidden" style={{ width: w, height: h, background: "#fff" }} data-present-slide={slide.index}>
        {fx && slides[fx.from] && fx.play.leave && (
          <div key={`out-${fx.key}`} className="absolute inset-0" style={fx.play.leave}>
            <SlideView slide={slides[fx.from]} scale={scale} />
          </div>
        )}
        <div key={fx ? `in-${fx.key}` : "in"} className="absolute inset-0" style={fx?.play.enter} data-transition={slide.transition?.kind ?? "none"}>
          <SlideView slide={slide} scale={scale} />
        </div>
      </div>
      <div
        aria-live="polite"
        className="pointer-events-none absolute bottom-4 left-1/2 -translate-x-1/2 rounded-full px-3.5 py-1.5 text-[12.5px] font-semibold transition-opacity duration-300"
        style={{ background: "rgba(0,0,0,0.6)", color: "#fff", opacity: hint ? 1 : 0 }}
      >
        {at + 1} / {slides.length}
        {last ? " · 마지막 장" : ""} · ← → 넘기기 · Esc 끝내기
      </div>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          close();
        }}
        className="absolute right-4 top-4 rounded-full border-0 px-3.5 py-1.5 text-[12.5px] font-semibold transition-opacity duration-300"
        style={{ background: "rgba(255,255,255,0.14)", color: "#fff", opacity: hint ? 1 : 0 }}
      >
        끝내기 (Esc)
      </button>
    </div>,
    document.body,
  );
}
