// A structured agent's conversation: what it was asked, what it said, what it did — no terminal.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { api, type TranscriptEntry } from "../lib/api";
import { ReportFold, isReport, isReportBundle, splitReports } from "./ReportFold";
import { Markdown } from "./Markdown";
import { UP_KEYS, followAfterScroll, movedUp } from "../lib/followScroll";

/** What the screen shows: only the current conversation (after its last "session" mark), at most 400 lines. The saved record keeps all of it. */
function shown(list: TranscriptEntry[]): TranscriptEntry[] {
  let from = 0;
  for (let i = list.length - 1; i >= 0; i--) {
    if (list[i].kind === "session") {
      from = i + 1;
      break;
    }
  }
  return list.slice(Math.max(from, list.length - 400)); // a long one drawn whole gets heavy
}

// React keys by entry identity, so a row keeps its key while older rows drop off the top
const keys = new WeakMap<TranscriptEntry, number>();
let keySeq = 0;
const keyOf = (e: TranscriptEntry) => {
  let k = keys.get(e);
  if (k == null) keys.set(e, (k = ++keySeq));
  return k;
};

/** Loads an agent's conversation and keeps it live. */
export function useTranscript(projectId: string | null, agentId: string) {
  const [entries, setEntries] = useState<TranscriptEntry[]>([]);
  useEffect(() => {
    if (!projectId) return;
    let alive = true;
    let off: (() => void) | undefined;
    void api.transcript(projectId, agentId).then((list) => alive && setEntries(shown(list)));
    void api
      .onEntry((e) => {
        if (e.projectId === projectId && e.agentId === agentId) setEntries((x) => shown([...x, e.entry]));
      })
      .then((u) => (alive ? (off = u) : u()));
    return () => {
      alive = false;
      off?.();
    };
  }, [projectId, agentId]);
  return entries;
}

const clock = (ms: number) => new Date(ms).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", hour12: false });
const spring = { type: "spring" as const, stiffness: 300, damping: 30 };

function Row({ e }: { e: TranscriptEntry }) {
  // a worker's report handed up to this agent: folded like the report feed's cards
  if (e.kind === "in" && isReport(e.text)) return <ReportFold text={e.text} />;
  if (e.kind === "in" && isReportBundle(e.text))
    return (
      <div className="flex flex-col gap-2">
        {splitReports(e.text).map((text, i) => (
          <ReportFold key={i} text={text} />
        ))}
      </div>
    );
  if (e.kind === "tool")
    return (
      <div className="flex items-center gap-2 px-1 text-[12px] text-ink-2">
        <span className="size-1.5 shrink-0 rounded-full" style={{ background: "var(--sky)" }} />
        <span className="min-w-0 truncate font-mono">{e.text}</span>
      </div>
    );
  if (e.kind === "in")
    return (
      <div className="max-w-[88%] self-end rounded-[14px_14px_4px_14px] px-3.5 py-2.5 text-[13px] leading-relaxed whitespace-pre-wrap select-text" style={{ background: "var(--me-bg)", color: "var(--me-fg)" }}>
        {e.text}
      </div>
    );
  if (e.kind === "done" || e.kind === "error")
    return (
      <div className="flex items-start gap-2 rounded-xl px-3 py-2 text-[12.5px] leading-relaxed select-text" style={{ background: e.kind === "done" ? "rgba(127,176,138,0.14)" : "var(--block-bg)", color: e.kind === "done" ? "var(--work-ink)" : "var(--block-ink)" }}>
        <span className="shrink-0 font-semibold">{e.kind === "done" ? "✓ 한 차례 마침" : "⚠ 문제"}</span>
        <span className="min-w-0 line-clamp-3">{e.text}</span>
      </div>
    );
  return (
    <div className="glass-soft max-w-[92%] self-start rounded-[14px_14px_14px_4px] px-3.5 py-2.5 text-[13px] leading-relaxed select-text">
      <Markdown text={e.text} />
    </div>
  );
}

/** Full conversation view (agent detail). */
export function Transcript({ projectId, agentId, working }: { projectId: string | null; agentId: string; working: boolean }) {
  const entries = useTranscript(projectId, agentId);
  const box = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  // follow new lines only while the reader is at the bottom; otherwise offer a way back down
  const pinned = useRef(true);
  const lastTop = useRef(0);
  // while the reader is up: the row at the top edge and how far it sits below that edge, so the view can
  // stay on the same text when rows above it come or go (the 400-line cap drops the oldest)
  const anchor = useRef<{ key: number; gap: number } | null>(null);
  const [away, setAway] = useState(false);
  const topRow = () => {
    const el = box.current;
    const inner = content.current;
    if (!el || !inner) return null;
    for (const row of Array.from(inner.children) as HTMLElement[]) {
      if (!row.dataset.row) continue;
      if (row.offsetTop + row.offsetHeight > el.scrollTop) return { key: Number(row.dataset.row), gap: row.offsetTop - el.scrollTop };
    }
    return null;
  };
  // 따라가기를 멈춘다 (사용자가 직접 위로 올렸을 때만 부른다)
  const stopFollow = () => {
    const el = box.current;
    if (!el || !pinned.current) return;
    pinned.current = false;
    anchor.current = topRow();
    setAway(true);
  };
  const snap = (el: HTMLDivElement) => ({ top: el.scrollTop, lastTop: lastTop.current, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight });
  const onScroll = () => {
    const el = box.current;
    if (!el) return;
    // 스크롤 이벤트만으로는 멈추지 않는다 (프로그램이 옮긴 스크롤·내용 줄어 밀린 스크롤 무시). 스크롤바를 끌어 올린 것만 멈춤.
    if (grabbing.current && movedUp(snap(el))) stopFollow();
    pinned.current = followAfterScroll(pinned.current, snap(el));
    lastTop.current = el.scrollTop;
    if (!pinned.current) anchor.current = topRow();
    setAway(!pinned.current);
  };
  // 사용자 입력만 멈춤으로 본다: 휠 위, 터치로 위로 끌기, 위쪽 키, 스크롤바 끌기
  const onWheel = (e: React.WheelEvent) => {
    if (e.deltaY < 0) stopFollow();
  };
  const lastY = useRef<number | null>(null);
  const onTouchStart = (e: React.TouchEvent) => {
    lastY.current = e.touches[0]?.clientY ?? null;
  };
  const onTouchMove = (e: React.TouchEvent) => {
    const y = e.touches[0]?.clientY;
    if (y == null) return;
    if (lastY.current != null && y > lastY.current) stopFollow(); // 손가락이 아래로 = 내용이 위로
    lastY.current = y;
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (UP_KEYS.has(e.key)) stopFollow();
  };
  // 스크롤바(오른쪽 띠)를 누른 채로 끌면 grabbing. 끌어 올리는 스크롤만 멈춤으로 본다.
  const grabbing = useRef(false);
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = box.current;
    if (!el) return;
    if (e.clientX > el.getBoundingClientRect().left + el.clientWidth) {
      grabbing.current = true;
      window.addEventListener("pointerup", () => (grabbing.current = false), { once: true });
    }
  };
  const toBottom = () => {
    const el = box.current;
    if (!el) return;
    pinned.current = true;
    anchor.current = null;
    setAway(false);
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  };
  // after every change of the rows: while following, go to the bottom at once (no smooth scroll, so a stream
  // of new lines can't cancel it halfway). Otherwise keep the reader on the same row; the offsets are layout
  // values, so animations in flight don't shift them
  useLayoutEffect(() => {
    const el = box.current;
    const inner = content.current;
    if (!el || !inner) return;
    if (pinned.current) {
      el.scrollTop = el.scrollHeight;
      lastTop.current = el.scrollTop;
      anchor.current = null;
      return;
    }
    const a = anchor.current;
    const row = a && inner.querySelector<HTMLElement>(`[data-row="${a.key}"]`);
    if (a && row) {
      el.scrollTop = row.offsetTop - a.gap;
      lastTop.current = el.scrollTop;
    }
    anchor.current = topRow();
  }, [entries]);
  useEffect(() => {
    const el = box.current;
    const inner = content.current;
    if (!el || !inner) return;
    // height changes that don't come with a new entry (a long last line, the working dots, a box resize,
    // an image loading) re-pin at once while following
    const stick = () => {
      if (!pinned.current) return;
      el.scrollTop = el.scrollHeight;
      lastTop.current = el.scrollTop;
    };
    const ro = new ResizeObserver(stick);
    ro.observe(inner);
    ro.observe(el);
    stick();
    return () => ro.disconnect();
  }, []);
  return (
    <div className="relative flex min-h-0 flex-auto flex-col">
    {/* overflow-anchor off: the browser must not move the reader on its own; following and the reader's place are kept here */}
    <div
      ref={box}
      tabIndex={-1}
      onScroll={onScroll}
      onWheel={onWheel}
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onKeyDown={onKeyDown}
      onPointerDown={onPointerDown}
      style={{ overflowAnchor: "none" }}
      className="flex min-h-0 flex-auto flex-col overflow-y-auto p-4"
    >
     <div ref={content} className="relative flex min-h-full flex-col gap-2">
      {entries.length === 0 && <span className="m-auto text-[13px] text-ink-2">아직 주고받은 내용이 없어요.</span>}
      <AnimatePresence initial={false}>
        {entries.map((e, i) => (
          <motion.div key={keyOf(e)} data-row={keyOf(e)} layout initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={spring} className="flex flex-col">
            <Row e={e} />
            {i > 0 && e.at - entries[i - 1].at > 5 * 60_000 && <span className="self-center text-[10.5px] text-ink-2">{clock(e.at)}</span>}
          </motion.div>
        ))}
      </AnimatePresence>
      {working && (
        <div className="flex gap-1 self-start px-2 py-1" aria-label="작업 중">
          {[0, 1, 2].map((i) => (
            <span key={i} className="s-work size-1.5 rounded-full" style={{ background: "var(--text2)", animationDelay: `${i * 0.2}s` }} />
          ))}
        </div>
      )}
     </div>
    </div>
    {away && (
      <button
        onClick={toBottom}
        className="glass absolute bottom-3 left-1/2 min-h-[32px] -translate-x-1/2 rounded-full px-3.5 text-[12.5px] font-medium"
      >
        ↓ 새 글
      </button>
    )}
    </div>
  );
}

/** Last few lines, for small cards (focus view). */
export function TranscriptPeek({ projectId, agentId, dark }: { projectId: string | null; agentId: string; dark?: boolean }) {
  const muted = dark ? "#a89c8e" : "var(--text2)";
  const entries = useTranscript(projectId, agentId).filter((e) => e.kind !== "in").slice(-5);
  return (
    <div className="flex h-full min-h-[116px] flex-col justify-end gap-1 overflow-hidden p-1">
      {entries.length === 0 && <span className="m-auto text-[11.5px]" style={{ color: muted }}>시작하는 중…</span>}
      {entries.map((e, i) => (
        <span key={`${e.at}-${i}`} className={`truncate text-[11.5px] ${e.kind === "tool" ? "font-mono" : ""}`} style={{ color: e.kind === "tool" ? muted : undefined, opacity: i === entries.length - 1 ? 1 : 0.6 }}>
          {e.kind === "tool" ? "· " : ""}
          {e.text.split("\n")[0]}
        </span>
      ))}
    </div>
  );
}
