// 실시간 화면: 작업자 한 명이 지금 하는 일을 대화 그대로 보여 주고, 맨 아래 칸으로 바로 지시하게 한다.
// 작업자 화면(AgentScreen)과 팀 탭의 칸이 이 컴포넌트를 같이 쓴다. 칸이 작으면 compact로 줄인다.
import { useEffect, useState } from "react";
import { api, type Agent, type WaitingItem } from "../lib/api";
import { useApp } from "../store";
import { catName } from "./critters/pixel/coats";
import { TerminalView } from "./LazyTerminal";
import { Transcript } from "./Transcript";

const KIND_LABEL: Record<string, string> = { user: "내 메시지", report: "보고", notice: "고장 알림" };

/** '방금' · '3분 전' · '2시간 전' */
function agoText(at: number, now: number): string {
  const min = Math.floor(Math.max(0, now - at) / 60000);
  if (min < 1) return "방금";
  if (min < 60) return `${min}분 전`;
  return `${Math.floor(min / 60)}시간 전`;
}

/**
 * What the 총괄 (or a 팀장) still has to take in: its line (see `inbox`). Nothing when the line is empty.
 * Full size: a thin row that opens to the list in order. Compact (a small cell): only the count.
 */
function ReceiveLine({ projectId, agentId, dark, compact }: { projectId: string | null; agentId: string; dark: boolean; compact: boolean }) {
  const waiting = useApp((s) => (projectId ? s.teams[projectId]?.waiting : undefined));
  const items: WaitingItem[] = (waiting ?? []).filter((w) => w.to === agentId);
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // the waiting times move on by themselves while something waits
  const [, tick] = useState(0);
  const any = items.length > 0;
  useEffect(() => {
    if (!any) return;
    const t = setInterval(() => tick((n) => n + 1), 15000);
    return () => clearInterval(t);
  }, [any]);
  if (!any || !projectId) return null;

  const box = dark
    ? { background: "rgba(255,248,238,0.07)", border: "1px solid rgba(255,240,220,0.14)", color: "#f3ece2" }
    : { background: "var(--chip)", border: "1px solid var(--line)", color: "var(--text2)" };

  if (compact)
    return (
      <div className="mx-2 mb-1.5 flex">
        <span className="rounded px-1.5 py-px text-[11px] font-semibold" style={{ background: "var(--block-bg)", color: "var(--block-ink)" }}>
          받을 것 {items.length}개
        </span>
      </div>
    );

  return (
    <div className="mx-3 mb-2 rounded-xl text-[12px]" style={box}>
      <button type="button" onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-2 px-3 py-1.5 text-left">
        <span className="font-semibold">받을 것 {items.length}개</span>
        <span className="flex-auto" />
        <span className="shrink-0 opacity-70">{open ? "접기" : "펼치기"}</span>
      </button>
      {open && (
        <ol className="flex flex-col gap-1 px-3 pb-2">
          {items.map((w, i) => (
            <li key={`${w.to}-${w.at}-${i}`} className="flex min-w-0 items-center gap-2">
              <span className="shrink-0 font-mono opacity-70">{i + 1}.</span>
              <span className="shrink-0 rounded px-1 text-[11px]" style={{ background: "rgba(127,127,127,0.18)" }}>
                {KIND_LABEL[w.kind] ?? w.kind}
              </span>
              <span className="min-w-0 flex-auto truncate">{w.summary}</span>
              <span className="shrink-0 opacity-70">{agoText(w.at, Date.now())}</span>
              {w.kind === "user" && w.to === "lead" && (
                <button
                  type="button"
                  className="shrink-0 underline"
                  onClick={() => {
                    setErr(null);
                    api.cancelToLead(projectId, w.msgId).catch((e) => setErr(String(e)));
                  }}
                >
                  취소
                </button>
              )}
            </li>
          ))}
        </ol>
      )}
      {err && <div className="px-3 pb-2 text-[11px] opacity-80">{err}</div>}
    </div>
  );
}

export function LiveScreen({
  projectId,
  agent,
  parent,
  compact = false,
  className = "",
}: {
  projectId: string | null;
  agent: Agent;
  parent: Agent | undefined;
  /** 팀 탭의 작은 칸: 머리줄과 입력칸을 한 줄로 줄인다 */
  compact?: boolean;
  className?: string;
}) {
  const [text, setText] = useState("");
  const live = (agent.structured || agent.ptyId != null) && agent.status !== "off" && agent.status !== "done";

  const send = () => {
    const v = text.trim();
    if (!v) return;
    void useApp.getState().messageAgent(agent.id, v);
    setText("");
  };

  return (
    <div
      className={`flex min-h-0 min-w-0 flex-col overflow-hidden rounded-2xl ${agent.structured ? "glass" : ""} ${className}`}
      style={agent.structured ? undefined : { background: "var(--term-bg)", color: "#e9e1d5", boxShadow: "0 20px 40px rgba(120,90,50,0.22)" }}
    >
      <div
        className={`flex items-center gap-2.5 ${compact ? "px-2.5 py-1.5 text-[11.5px]" : "px-3.5 py-2.5 text-[12.5px]"}`}
        style={agent.structured ? { borderBottom: "1px solid var(--line)", color: "var(--text2)" } : { borderBottom: "1px solid rgba(255,240,220,0.10)", color: "#a89c8e" }}
      >
        <span className="truncate font-mono">claude · {agent.model} · {agent.cwd}</span>
        <span className="flex-auto" />
        <span className="shrink-0 whitespace-nowrap">{live ? "실시간 화면" : "작업 종료"}</span>
      </div>
      <div className={agent.structured ? "flex min-h-0 flex-auto flex-col" : "min-h-0 flex-auto p-3"}>
        {agent.structured ? (
          <Transcript key={agent.id} projectId={projectId} agentId={agent.id} working={agent.status === "work"} />
        ) : live ? (
          <TerminalView ptyId={agent.ptyId} className="h-full w-full" />
        ) : (
          <div className="flex h-full items-center justify-center text-[13px]" style={{ color: "#a89c8e" }}>
            작업 종료
          </div>
        )}
      </div>
      <ReceiveLine projectId={projectId} agentId={agent.id} dark={!agent.structured} compact={compact} />
      <div
        className={`flex items-center gap-2.5 rounded-xl pl-3.5 pr-1.5 ${compact ? "mx-2 mb-2 py-1" : "mx-3 mb-3 py-1.5"}`}
        style={
          agent.structured
            ? { background: "var(--chip)", border: "1px solid var(--line)" }
            : { background: "rgba(255,248,238,0.07)", border: "1px solid rgba(255,240,220,0.14)" }
        }
      >
        <span className="font-mono" style={{ color: "var(--amber)" }}>›</span>
        <input
          aria-label={`${catName(agent)}에게 메시지 보내기`}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault();
              send();
            }
          }}
          disabled={!live}
          placeholder={compact ? "직접 지시하기" : parent ? `직접 지시하기 — 입력하면 ${catName(parent)}에게도 기록돼요` : "메시지 보내기"}
          className={`min-w-0 flex-auto border-0 bg-transparent font-mono outline-none ${compact ? "min-h-[28px] text-[12.5px]" : "min-h-[34px] text-[13px]"}`}
          style={{ color: agent.structured ? "var(--text)" : "#f3ece2" }}
        />
        <button
          onClick={send}
          disabled={!live || !text.trim()}
          className={`rounded-[9px] px-3 font-semibold disabled:opacity-50 ${compact ? "min-h-[28px] text-[12px]" : "min-h-[34px] text-[13px]"}`}
          style={{ background: "var(--amber)", color: "#1c1814" }}
        >
          {compact ? "보내기" : "메시지 보내기"}
        </button>
      </div>
    </div>
  );
}
