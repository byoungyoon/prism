// The capture window: one image large, fit to the window or at its original size, with the
// others a button (or ← →) away. Esc closes it.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { isRemote } from "../lib/transport";
import { useShotUrls, type ShotsTarget } from "./Shots";

const closeWindow = () => (isRemote ? window.close() : void getCurrentWindow().close());

const pill = "min-h-8 shrink-0 cursor-pointer rounded-full border-0 px-3.5 text-[12.5px] font-semibold disabled:cursor-default disabled:opacity-40";
const look = (on: boolean) => (on ? { background: "var(--navy)", color: "var(--me-fg)" } : { background: "var(--chip)", color: "var(--text)" });

export function ShotViewer({ pid, taskId, paths, start, dark }: ShotsTarget) {
  const urls = useShotUrls(pid, taskId, paths);
  const [at, setAt] = useState(start);
  const [original, setOriginal] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const many = paths.length > 1;
  const url = urls[at];
  const go = (step: number) => setAt((i) => Math.min(Math.max(i + step, 0), paths.length - 1));

  useEffect(() => {
    document.documentElement.classList.toggle("t-dark", dark);
    document.documentElement.classList.toggle("t-light", !dark);
    document.title = `${taskId} 바뀐 화면`;
  }, [dark, taskId]);

  useLayoutEffect(() => {
    stage.current?.scrollTo(0, 0);
  }, [at, original]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "ArrowLeft") go(-1);
      else if (e.key === "ArrowRight") go(1);
      else if (e.key === "Escape") closeWindow();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [paths.length]);

  return (
    <main className="flex h-full min-w-0 flex-col" style={{ background: "var(--bg2)" }}>
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 px-3 py-2" style={{ borderBottom: "1px solid var(--line)" }}>
        <div className="flex min-w-0 items-center gap-2">
          <span className="font-mono text-[12px] font-semibold">{taskId}</span>
          {many && (
            <>
              <button onClick={() => go(-1)} disabled={at === 0} aria-label="이전 캡처" className={pill} style={look(false)}>
                ‹ 이전
              </button>
              <span aria-live="polite" className="text-[12.5px] text-ink-2 tabular-nums">
                {at + 1} / {paths.length}
              </span>
              <button onClick={() => go(1)} disabled={at === paths.length - 1} aria-label="다음 캡처" className={pill} style={look(false)}>
                다음 ›
              </button>
            </>
          )}
        </div>
        <div className="flex gap-1.5" role="group" aria-label="보기 크기">
          <button onClick={() => setOriginal(false)} aria-pressed={!original} className={pill} style={look(!original)}>
            화면 맞춤
          </button>
          <button onClick={() => setOriginal(true)} aria-pressed={original} className={pill} style={look(original)}>
            원본 크기
          </button>
        </div>
      </header>
      {/* the image is centred with auto margins, so a large one can still be scrolled to every edge */}
      <div ref={stage} className="flex min-h-0 flex-auto overflow-auto p-3">
        {url ? (
          <img
            src={url}
            alt={`바뀐 화면 캡처 ${at + 1}`}
            title={original ? "눌러서 화면에 맞추기" : "눌러서 원본 크기로 보기"}
            onClick={() => setOriginal((v) => !v)}
            className={original ? "m-auto block max-w-none shrink-0 cursor-zoom-out" : "block h-full w-full min-w-0 cursor-zoom-in object-contain"}
          />
        ) : (
          <span className="m-auto text-[13px] text-ink-2">{url === null ? "캡처를 열지 못했어요" : "캡처 불러오는 중…"}</span>
        )}
      </div>
    </main>
  );
}
