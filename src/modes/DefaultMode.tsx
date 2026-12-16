// The 기본 work mode: the 관제탑 as it has always been. The left 총괄 chat, the office in the middle,
// the 작업 보드 on the right; on a phone three tabs (총괄 · 사무실 · 보드).
import { useEffect, useState } from "react";
import { motion } from "motion/react";
import { useShallow } from "zustand/react/shallow";
import { useApp, useShownTeams, waitsForMe } from "../store";
import { LeadChat } from "../components/LeadChat";
import { UnifiedChat } from "../components/UnifiedChat";
import { TaskBoard } from "../components/TaskBoard";
import { CenterOffice } from "../components/office/CenterOffice";
import { TodayPanel, TODAY_W } from "../components/today/TodayPanel";
import { useNarrow } from "./useNarrow";

/** Center of the 관제탑: every team's reports (the 작업 보드 on the right shows the floors). */
export function CenterPanel() {
  return (
    <div className="relative flex min-w-0 flex-[999_1_480px] flex-col">
      <CenterOffice />
    </div>
  );
}

/** The left side: one conversation. A single team gets its 총괄 chat; several share one timeline
 * where "@팀이름" picks who gets each order. */
export function LeadColumn() {
  const many = useShownTeams().length > 1;
  return many ? <UnifiedChat /> : <LeadChat />;
}

// The 총괄 chat's width on a desktop window: dragged on its right edge, kept on this device.
const LEAD_KEY = "prism.leadWidth";
const LEAD_MIN = 280;
const LEAD_DEFAULT = 400;
const CENTER_MIN = 400; // the office in the middle keeps at least this much
const BOARD_W = 360; // the 작업 보드 on the right, when it is shown

/** the widest the chat may be at this window width: 60% of the window, and the middle (and board) keep room */
const leadMax = (vw: number, boardOn: boolean, todayW: number) =>
  Math.max(LEAD_MIN, Math.min(Math.floor(vw * 0.6), vw - CENTER_MIN - (boardOn ? BOARD_W : 0) - todayW - 60));

const readLeadWidth = () => {
  try {
    const n = Number(localStorage.getItem(LEAD_KEY));
    return Number.isFinite(n) && n > 0 ? n : LEAD_DEFAULT;
  } catch {
    return LEAD_DEFAULT;
  }
};

/** the 총괄 column with a drag handle on its right edge (the gap to the middle) */
function ResizableLead({ boardOn, todayW }: { boardOn: boolean; todayW: number }) {
  const [want, setWant] = useState(readLeadWidth);
  const [vw, setVw] = useState(() => window.innerWidth);
  const [dragging, setDragging] = useState(false);
  useEffect(() => {
    const on = () => setVw(window.innerWidth);
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  const max = leadMax(vw, boardOn, todayW);
  // the stored width is kept, so a window that grows again gets the wider column back
  const width = Math.min(Math.max(want, LEAD_MIN), max);

  const save = (w: number) => {
    try {
      localStorage.setItem(LEAD_KEY, String(w));
    } catch {
      /* private mode */
    }
  };

  const startDrag = (e: React.PointerEvent) => {
    e.preventDefault();
    const x0 = e.clientX;
    const w0 = width;
    const cap = leadMax(window.innerWidth, boardOn, todayW);
    let last = w0;
    const prevCursor = document.body.style.cursor;
    const prevSelect = document.body.style.userSelect;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    setDragging(true);
    const move = (ev: PointerEvent) => {
      last = Math.round(Math.min(Math.max(w0 + ev.clientX - x0, LEAD_MIN), cap));
      setWant(last);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevSelect;
      setDragging(false);
      save(last);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  const reset = () => {
    setWant(LEAD_DEFAULT);
    save(LEAD_DEFAULT);
  };

  // keyboard: ← → move the edge a little (the handle is a focusable separator)
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const next = Math.min(Math.max(width + (e.key === "ArrowRight" ? 16 : -16), LEAD_MIN), max);
    setWant(next);
    save(next);
  };

  return (
    <div
      className="relative flex min-h-0 shrink-0 flex-col [&>section]:max-w-none [&>section]:min-w-0 [&>section]:flex-auto"
      style={{ width }}
    >
      <LeadColumn />
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="총괄 채팅 너비 조절"
        aria-valuemin={LEAD_MIN}
        aria-valuemax={max}
        aria-valuenow={width}
        tabIndex={0}
        title="끌어서 너비 바꾸기 · 더블클릭하면 기본 너비"
        onPointerDown={startDrag}
        onDoubleClick={reset}
        onKeyDown={onKey}
        className="group absolute inset-y-0 -right-[9px] z-10 flex w-[18px] cursor-col-resize items-center justify-center outline-none"
      >
        <span
          className={`h-12 w-[3px] rounded-full transition-colors ${
            dragging ? "bg-[var(--amber)]" : "bg-[var(--line)] group-hover:bg-[var(--amber)] group-focus-visible:bg-[var(--amber)]"
          }`}
        />
      </div>
    </div>
  );
}

export const PHONE_TABS = [
  { id: "chat", label: "총괄" },
  { id: "feed", label: "사무실" },
  { id: "board", label: "보드" },
  { id: "today", label: "오늘" },
] as const;

export function DefaultMode() {
  const { left, right } = useApp(useShallow((s) => ({ left: s.left, right: s.right })));
  const narrow = useNarrow();
  const [tab, setTab] = useState<(typeof PHONE_TABS)[number]["id"]>("chat");
  // a clicked notification: the 허락 칸 sits in the chat tab
  const askFocus = useApp((s) => s.askFocus);
  useEffect(() => {
    // only a fresh click: an old one (nothing to scroll to) mustn't move the tab later
    if (askFocus && Date.now() - askFocus.at < 3000) setTab("chat");
  }, [askFocus]);
  const pending = useShownTeams().reduce(
    (n, { team }) => n + team.chat.filter(waitsForMe).length,
    0,
  );

  return narrow ? (
      <div className="relative flex min-h-0 min-w-0 flex-auto flex-col gap-2 p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
        <div role="tablist" aria-label="화면" className="glass flex max-w-full gap-0.5 self-center rounded-full p-1">
          {PHONE_TABS.map((t) => {
            const on = tab === t.id;
            return (
              <button key={t.id} role="tab" aria-selected={on} onClick={() => setTab(t.id)} className="relative flex min-h-10 items-center gap-1.5 rounded-full border-0 bg-transparent px-5 text-[13.5px] font-medium" style={{ color: on ? "#2B2520" : "var(--text)" }}>
                {on && <motion.span layoutId="phone-tab" className="absolute inset-0 rounded-full" style={{ background: "var(--amber)" }} />}
                <span className="relative">{t.label}</span>
                {t.id === "feed" && pending > 0 && (
                  <span className="relative rounded-full px-1.5 text-[11px] font-semibold" style={{ background: "var(--block)", color: "#fff" }}>
                    {pending}
                  </span>
                )}
              </button>
            );
          })}
        </div>
        {/* panels fill the phone width */}
        <div className="flex min-h-0 min-w-0 flex-auto flex-col [&>section]:max-w-none [&>section]:min-w-0 [&>section]:flex-auto">
          {tab === "chat" ? <LeadColumn /> : tab === "feed" ? <CenterOffice /> : tab === "today" ? <TodayPanel compact /> : <TaskBoard />}
        </div>
      </div>
    ) : (
    <div className="relative flex min-h-0 flex-auto gap-3 p-3">
      {left && <ResizableLead boardOn={right} todayW={TODAY_W} />}
      <CenterPanel />
      <TodayPanel />
      {right && <TaskBoard />}
    </div>
    );
}
