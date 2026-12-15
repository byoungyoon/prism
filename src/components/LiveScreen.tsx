// 실시간 화면: 작업자 한 명이 지금 하는 일을 대화 그대로 보여 주고, 맨 아래 칸으로 바로 지시하게 한다.
// 작업자 화면(AgentScreen)과 팀 탭의 칸이 이 컴포넌트를 같이 쓴다. 칸이 작으면 compact로 줄인다.
import { useState } from "react";
import type { Agent } from "../lib/api";
import { useApp } from "../store";
import { catName } from "./critters/pixel/coats";
import { TerminalView } from "./LazyTerminal";
import { Transcript } from "./Transcript";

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
