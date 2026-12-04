// 발표 연습: the presenter's own screen over the whole display. The current slide large, the next
// one small, the slide's speaker notes, a running clock (pause / 처음부터) and how long each slide
// took. → ↓ Space Enter PageDown or a click on the slide go on; ← ↑ Backspace PageUp go back;
// Home / End jump; P pauses; Esc (or leaving full screen) ends it. Hidden slides are skipped.
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { SlideView } from "./SlideView";
import { shownSlides } from "./slideCanvas";
import type { Deck, Slide } from "./model";

export interface PresenterViewProps {
  deck: Deck;
  /** the slide (index in deck.slides()) to start on */
  start: number;
  onClose(): void;
}

/** ms → "m:ss" (or "h:mm:ss") */
export function clock(ms: number): string {
  const t = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = String(t % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

function Fit({ slide, w, h, label }: { slide: Slide; w: number; h: number; label?: string }) {
  const scale = Math.min(w / slide.width, h / slide.height);
  return (
    <div
      aria-label={label}
      className="relative overflow-hidden rounded-md shadow-[0_4px_24px_rgba(0,0,0,0.45)]"
      style={{ width: slide.width * scale, height: slide.height * scale, background: "#fff" }}
    >
      <SlideView slide={slide} scale={scale} />
    </div>
  );
}

const KEY_NEXT = new Set(["ArrowRight", "ArrowDown", " ", "Enter", "PageDown", "n"]);
const KEY_BACK = new Set(["ArrowLeft", "ArrowUp", "Backspace", "PageUp"]);

export function PresenterView({ deck, start, onClose }: PresenterViewProps) {
  const slides = shownSlides(deck);
  const [at, setAt] = useState(() => {
    const i = slides.findIndex((s) => s.index >= start);
    return i >= 0 ? i : 0;
  });
  const [size, setSize] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }));
  const [running, setRunning] = useState(true);
  /** total time and time per shown slide (ms), advanced by the ticker */
  const [elapsed, setElapsed] = useState(0);
  const [times, setTimes] = useState<number[]>(() => slides.map(() => 0));
  const last = useRef(performance.now());
  const atRef = useRef(at);
  atRef.current = at;
  const root = useRef<HTMLDivElement>(null);
  const closing = useRef(false);

  const close = useCallback(() => {
    if (closing.current) return;
    closing.current = true;
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    onClose();
  }, [onClose]);

  // the clock: adds the time since the last tick to the total and to the slide being shown
  useEffect(() => {
    last.current = performance.now();
    if (!running) return;
    const t = window.setInterval(() => {
      const now = performance.now();
      const d = now - last.current;
      last.current = now;
      setElapsed((e) => e + d);
      setTimes((ts) => {
        const next = ts.length === slides.length ? [...ts] : slides.map((_, i) => ts[i] ?? 0);
        next[atRef.current] = (next[atRef.current] ?? 0) + d;
        return next;
      });
    }, 250);
    return () => clearInterval(t);
  }, [running, slides.length]);

  const go = useCallback((d: number) => setAt((i) => Math.max(0, Math.min(slides.length - 1, i + d))), [slides.length]);
  const restart = () => {
    setElapsed(0);
    setTimes(slides.map(() => 0));
    setAt(0);
    last.current = performance.now();
    setRunning(true);
  };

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

  const onKeyDown = (e: React.KeyboardEvent) => {
    e.stopPropagation();
    const k = e.key;
    if (k === "Escape") close();
    else if (KEY_NEXT.has(k)) go(1);
    else if (KEY_BACK.has(k)) go(-1);
    else if (k === "Home") setAt(0);
    else if (k === "End") setAt(slides.length - 1);
    else if (k === "p" || k === "P" || k === "ㅔ") setRunning((r) => !r);
    else if (k === "r" || k === "R" || k === "ㄱ") restart();
    else return;
    e.preventDefault();
  };

  const slide = slides[at];
  if (!slide) return null;
  const next = slides[at + 1];
  let notes = "";
  try {
    notes = deck.notes(slide.index);
  } catch {
    /* no notes */
  }

  // layout: big slide on the left, a side column (next slide, clock, notes) on the right
  const pad = 24;
  const side = Math.max(260, Math.min(420, size.w * 0.3));
  const bottom = 64;
  const bigW = size.w - side - pad * 3;
  const bigH = size.h - pad * 2 - 40 - bottom;
  const smallW = side;
  const smallH = Math.min(side * (slide.height / slide.width), size.h * 0.24);
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  const chip = "rounded-full border-0 px-3 py-1 text-[12px] font-semibold";
  const maxTime = Math.max(1, ...times);

  return createPortal(
    <div
      ref={root}
      role="dialog"
      aria-label="발표 연습"
      aria-modal="true"
      tabIndex={-1}
      onKeyDown={onKeyDown}
      data-presenter-view
      className="fixed inset-0 z-[1000] flex flex-col outline-none"
      style={{ background: "#16181d", color: "#e8eaf0", padding: pad, gap: 12 }}
    >
      {/* top bar */}
      <div className="flex h-7 shrink-0 items-center gap-3 text-[13px]">
        <span className="font-semibold">발표 연습</span>
        <span className="tabular-nums" style={{ color: "#9aa1ad" }}>
          {at + 1} / {slides.length}장
        </span>
        <span className="ml-auto text-[11.5px]" style={{ color: "#7d8492" }}>
          → 스페이스 클릭 다음 · ← 이전 · P 일시정지 · R 처음부터 · Esc 나가기
        </span>
        <button type="button" onClick={close} className={chip} style={{ background: "rgba(255,255,255,0.12)", color: "#fff" }}>
          나가기 (Esc)
        </button>
      </div>

      <div className="flex min-h-0 flex-1" style={{ gap: pad }}>
        {/* current slide: a click goes on, a right-click back */}
        <div
          className="flex min-w-0 flex-1 cursor-pointer items-center justify-center"
          data-present-slide={slide.index}
          onClick={() => go(1)}
          onContextMenu={(e) => {
            e.preventDefault();
            go(-1);
          }}
        >
          <Fit slide={slide} w={bigW} h={bigH} label={`지금 슬라이드 ${at + 1}`} />
        </div>

        <div className="flex shrink-0 flex-col" style={{ width: side, gap: 14 }}>
          {/* clock */}
          <div className="rounded-lg p-3" style={{ background: "#1f232b" }}>
            <div className="flex items-baseline justify-between">
              <span className="text-[11.5px]" style={{ color: "#9aa1ad" }}>
                경과 시간{running ? "" : " · 멈춤"}
              </span>
              <span className="text-[11.5px] tabular-nums" style={{ color: "#9aa1ad" }}>
                이 장 {clock(times[at] ?? 0)}
              </span>
            </div>
            <div data-timer className="text-[38px] leading-tight font-semibold tabular-nums" style={{ color: running ? "#fff" : "#f0b45a" }}>
              {clock(elapsed)}
            </div>
            <div className="mt-1 flex gap-2">
              <button type="button" onClick={(e) => (stop(e), setRunning((r) => !r))} className={chip} style={{ background: running ? "rgba(255,255,255,0.12)" : "#f0b45a", color: running ? "#fff" : "#2b2520" }}>
                {running ? "❚❚ 일시정지" : "▶ 다시 시작"}
              </button>
              <button type="button" onClick={(e) => (stop(e), restart())} className={chip} style={{ background: "rgba(255,255,255,0.12)", color: "#fff" }}>
                ↺ 처음부터
              </button>
            </div>
          </div>

          {/* next slide */}
          <div>
            <div className="mb-1.5 text-[11.5px]" style={{ color: "#9aa1ad" }}>
              {next ? `다음 슬라이드 (${at + 2})` : "다음 슬라이드 없음 — 마지막 장이에요"}
            </div>
            {next ? (
              <div className="cursor-pointer opacity-90" onClick={() => go(1)}>
                <Fit slide={next} w={smallW} h={smallH} label="다음 슬라이드" />
              </div>
            ) : (
              <div className="flex items-center justify-center rounded-md text-[12px]" style={{ width: smallW, height: smallH * 0.5, background: "#1f232b", color: "#7d8492" }}>
                발표 끝
              </div>
            )}
          </div>

          {/* notes */}
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="mb-1.5 text-[11.5px]" style={{ color: "#9aa1ad" }}>
              노트
            </div>
            <div data-presenter-notes className="min-h-0 flex-1 overflow-y-auto rounded-lg p-3 text-[16px] leading-relaxed whitespace-pre-wrap" style={{ background: "#1f232b", color: notes ? "#e8eaf0" : "#7d8492" }}>
              {notes || "이 슬라이드에는 노트가 없어요. 편집 화면 아래 '노트' 칸에 적을 수 있어요."}
            </div>
          </div>
        </div>
      </div>

      {/* time per slide: each bar is one slide, the current one highlighted; a click jumps there */}
      <div className="flex shrink-0 items-end gap-1 overflow-x-auto" style={{ height: bottom }} aria-label="장별 걸린 시간">
        {slides.map((s, i) => (
          <button
            key={s.index}
            type="button"
            onClick={(e) => (stop(e), setAt(i))}
            title={`${i + 1}장 · ${clock(times[i] ?? 0)}`}
            className="flex min-w-11 flex-1 flex-col items-center justify-end gap-0.5 border-0 bg-transparent p-0"
            style={{ maxWidth: 90 }}
          >
            <span className="text-[10.5px] tabular-nums" style={{ color: i === at ? "#fff" : "#9aa1ad" }}>
              {clock(times[i] ?? 0)}
            </span>
            <span
              className="w-full rounded-sm"
              style={{ height: 4 + 22 * ((times[i] ?? 0) / maxTime), background: i === at ? "#f0b45a" : "rgba(255,255,255,0.22)" }}
            />
            <span className="text-[10px] tabular-nums" style={{ color: i === at ? "#f0b45a" : "#7d8492" }}>
              {i + 1}
            </span>
          </button>
        ))}
      </div>
    </div>,
    document.body,
  );
}
