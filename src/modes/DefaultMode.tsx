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

export const PHONE_TABS = [
  { id: "chat", label: "총괄" },
  { id: "feed", label: "사무실" },
  { id: "board", label: "보드" },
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
          {tab === "chat" ? <LeadColumn /> : tab === "feed" ? <CenterOffice /> : <TaskBoard />}
        </div>
      </div>
    ) : (
    <div className="relative flex min-h-0 flex-auto gap-3 p-3">
      {left && <LeadColumn />}
      <CenterPanel />
      {right && <TaskBoard />}
    </div>
    );
}
