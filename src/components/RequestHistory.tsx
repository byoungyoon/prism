// 팀 탭: '내가 시킨 일' 히스토리. 한 줄이 내가 채팅에서 시킨 요청 하나 — 내가 한 말, 상태, 최종 요약.
// 최신이 위, 날짜마다 구분선. 누가 어떤 카드로 어떻게 했는지는 펼쳤을 때만 보인다.
// 한 일을 돌아보는 화면이라 여기서는 아무것도 결정하지 않는다 (적용은 작업 보드·채팅에서).
import { useState } from "react";
import type { Agent, ChatMsg, Task } from "../lib/api";
import { EtaBar } from "./EtaBar";
import { leading, steps } from "../lib/featureBoard";
import { STATUS_WORD, byDay, requests, type Request, type Status } from "../lib/requestHistory";

const TONE: Record<Status, { ink: string; bg: string }> = {
  run: { ink: "var(--text)", bg: "var(--chip)" },
  need: { ink: "var(--block-ink)", bg: "color-mix(in srgb, var(--block) 14%, transparent)" },
  done: { ink: "var(--text2)", bg: "transparent" },
};

const clock = (ms: number) => {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};
const day = (ms: number) => {
  const d = new Date(ms);
  return `${d.getMonth() + 1}/${d.getDate()}`;
};

function StatusPill({ status }: { status: Status }) {
  const t = TONE[status];
  return (
    <span className="shrink-0 rounded-full px-2 py-px text-[11px] font-semibold" style={{ color: t.ink, background: t.bg, border: status === "done" ? "1px solid var(--line)" : undefined }}>
      {STATUS_WORD[status]}
    </span>
  );
}

/** 펼친 세부: 카드마다 날짜 · 맡은 팀원 · 카드 번호 · 한 일(또는 지금 상태) */
function Details({ r, agents }: { r: Request; agents: Agent[] }) {
  if (!r.cards.length) return <p className="m-0 text-[12px] text-ink-2">총괄이 어떻게 나눌지 살펴보는 중이에요.</p>;
  const name = (t: Task) => t.who ?? agents.find((a) => a.id === t.assignee)?.name ?? null;
  const byId = new Map(r.cards.map((t) => [t.id, t]));
  const list = steps({ key: r.key, title: r.said, cards: r.cards, last: r.at, now: r.status !== "done" }, agents);
  return (
    <ol aria-label="어떻게 했는지" className="m-0 flex list-none flex-col gap-2 p-0">
      {list.map((s) => {
        const t = byId.get(s.id)!;
        return (
          <li key={s.id} className="flex min-w-0 flex-col gap-0.5 border-l-2 pl-2.5" style={{ borderColor: s.state?.problem ? "var(--block)" : "var(--line)" }}>
            <span className="flex flex-wrap items-center gap-1.5 text-[11.5px] text-ink-2">
              <span>{day(s.at)}</span>
              {name(t) && <span className="font-semibold">{name(t)}</span>}
              <span className="rounded px-1 font-mono text-[10.5px]" style={{ background: "var(--chip)" }}>
                {s.id}
              </span>
              {s.state && <span style={{ color: s.state.problem ? "var(--block-ink)" : undefined }}>{s.state.word}</span>}
            </span>
            <span className="text-[12.5px] leading-snug break-words select-text">{s.text}</span>
          </li>
        );
      })}
    </ol>
  );
}

function Item({ r, pid, agents, all }: { r: Request; pid: string; agents: Agent[]; all: Task[] }) {
  const [open, setOpen] = useState(false);
  const lead = r.status === "run" && r.cards.length ? leading({ key: r.key, title: r.said, cards: r.cards, last: r.at, now: true }, agents) : undefined;
  return (
    <li className="flex flex-col rounded-xl px-3 py-2.5" style={{ background: "var(--glass2)", boxShadow: open ? "0 0 0 2px var(--amber)" : "var(--shadow-sm)" }}>
      <button
        type="button"
        aria-expanded={open}
        data-critter-anchor={r.cards.map((t) => `task:${pid}:${t.id} report:${pid}:${t.id}`).join(" ") || undefined}
        onClick={() => setOpen(!open)}
        className="flex w-full min-w-0 cursor-pointer flex-col gap-1.5 border-0 bg-transparent p-0 text-left"
      >
        <span className="flex min-w-0 items-start gap-2">
          <span className="line-clamp-2 min-w-0 flex-auto text-[13px] leading-snug font-semibold">{r.old ? r.said : `“${r.said.trim()}”`}</span>
          <StatusPill status={r.status} />
        </span>
        {r.summary ? (
          <span className="line-clamp-2 text-[12.5px] leading-snug text-ink-2">{r.summary}</span>
        ) : (
          r.status === "run" && <span className="text-[12px] text-ink-2">{lead?.progress?.note ?? "하는 중이에요"}</span>
        )}
        {lead?.stage === "running" && <EtaBar task={lead} all={all} />}
        <span className="flex items-center gap-1.5 text-[11px] text-ink-2">
          {!r.old && <span>{clock(r.at)}</span>}
          {r.old && <span>예전 일</span>}
          <span aria-hidden="true">·</span>
          <span>{open ? "접기" : "자세히"}</span>
        </span>
      </button>
      {open && (
        <div className="mt-2.5 pt-2.5" style={{ borderTop: "1px solid var(--line)" }}>
          <Details r={r} agents={agents} />
        </div>
      )}
    </li>
  );
}

export function RequestHistory({ pid, chat, tasks, agents }: { pid: string; chat: ChatMsg[]; tasks: Task[]; agents: Agent[] }) {
  const list = requests(chat, tasks, agents);
  if (!list.length) return null;
  return (
    <div aria-label="내가 시킨 일" className="flex min-w-0 flex-col gap-3">
      {byDay(list).map((d) => (
        <section key={d.key} aria-label={d.label} className="flex flex-col gap-1.5">
          <h3 className="m-0 flex items-center gap-2 px-1 text-[12px] font-semibold text-ink-2">
            {d.label}
            <span className="h-px flex-auto" style={{ background: "var(--line)" }} />
          </h3>
          <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
            {d.items.map((r) => (
              <Item key={r.key} r={r} pid={pid} agents={agents} all={tasks} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
