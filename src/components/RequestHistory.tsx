// 팀 탭: '내가 시킨 일' 히스토리. 한 줄이 내가 채팅에서 시킨 요청 하나 — 내가 한 말, 상태, 최종 요약.
// 최신이 위, 날짜마다 구분선. 누가 어떤 카드로 어떻게 했는지는 펼쳤을 때만 보인다.
// 한 일을 돌아보는 화면이라 여기서는 아무것도 결정하지 않는다 (적용은 작업 보드·채팅에서).
import { useState } from "react";
import type { Agent, ChatMsg, Task } from "../lib/api";
import { useApp } from "../store";
import { EtaBar } from "./EtaBar";
import { RestartButton } from "./RestartButton";
import { catName } from "./critters/pixel/coats";
import { leading, steps } from "../lib/featureBoard";
import { STATUS_WORD, dayLabel, requests, split, type Block, type Request, type Status } from "../lib/requestHistory";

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
const ACT = "min-h-7 shrink-0 cursor-pointer rounded-full border-0 px-3 text-[12px] font-semibold";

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

/** 막힌 카드: 막힘 줄 → 이유(길면 줄이고 펼치기) → 할 수 있는 행동 한 개 */
function BlockBox({ b, pid, agents }: { b: Block; pid: string; agents: Agent[] }) {
  const goChat = useApp((s) => s.goChat);
  const [more, setMore] = useState(false);
  const who = b.stuckId ? agents.find((a) => a.id === b.stuckId) : undefined;
  const long = (b.reason?.length ?? 0) > 70;
  return (
    <div className="flex min-w-0 flex-col gap-1.5 rounded-lg px-2.5 py-2" style={{ background: "color-mix(in srgb, var(--block) 10%, transparent)" }}>
      <span className="min-w-0 text-[12px] leading-snug font-semibold break-words" style={{ color: "var(--block-ink)" }}>
        <span className="font-mono">{b.task.id}</span> {b.task.stage === "failed" ? "실패" : "막힘"} · {b.task.title}
      </span>
      {b.reason && (
        <span className="flex min-w-0 items-start gap-1.5">
          <span className={`min-w-0 flex-auto text-[12px] leading-snug break-words select-text ${more ? "" : "line-clamp-2"}`}>{b.reason}</span>
          {long && (
            <button type="button" aria-expanded={more} onClick={() => setMore(!more)} className="shrink-0 cursor-pointer border-0 bg-transparent p-0 text-[11.5px] text-ink-2 underline">
              {more ? "접기" : "펼치기"}
            </button>
          )}
        </span>
      )}
      <div className="flex flex-wrap items-center gap-1.5">
        {b.ask ? (
          <button type="button" onClick={() => goChat(pid, b.task.id)} className={ACT} style={{ background: "var(--block)", color: "#fff" }}>
            답하기
          </button>
        ) : who ? (
          <RestartButton projectId={pid} agentId={who.id} name={catName(who)} />
        ) : (
          <button type="button" onClick={() => goChat(pid, b.task.id, `${b.task.id} 왜 막혔어?`)} className={ACT} style={{ background: "var(--block)", color: "#fff" }}>
            총괄에게 물어보기
          </button>
        )}
      </div>
    </div>
  );
}

function Item({ r, pid, agents, all }: { r: Request; pid: string; agents: Agent[]; all: Task[] }) {
  const [open, setOpen] = useState(false);
  const goChat = useApp((s) => s.goChat);
  const openIn = useApp((s) => s.openIn);
  const lead = r.status === "run" && r.cards.length ? leading({ key: r.key, title: r.said, cards: r.cards, last: r.at, now: true }, agents) : undefined;
  const b = r.block;
  // 확인 필요 배지: 막힌 카드로 바로 간다 (멈춘 팀원은 작업 화면, 질문·실패는 채팅)
  const goBlock = () => (b?.stuckId ? openIn(pid, { name: "agent", id: b.stuckId }) : b && goChat(pid, b.task.id));
  const toggle = () => setOpen(!open);
  return (
    <li className="flex flex-col gap-2 rounded-xl px-3 py-2.5" style={{ background: "var(--glass2)", boxShadow: open ? "0 0 0 2px var(--amber)" : "var(--shadow-sm)" }}>
      <span className="flex min-w-0 items-start gap-2">
        <button
          type="button"
          aria-expanded={open}
          data-critter-anchor={r.cards.map((t) => `task:${pid}:${t.id} report:${pid}:${t.id}`).join(" ") || undefined}
          onClick={toggle}
          className="line-clamp-2 min-w-0 flex-auto cursor-pointer border-0 bg-transparent p-0 text-left text-[13px] leading-snug font-semibold"
        >
          {r.old ? r.said : `“${r.said.trim()}”`}
        </button>
        {b ? (
          <button
            type="button"
            onClick={goBlock}
            title="막힌 카드로 가요"
            aria-label={`${STATUS_WORD[r.status]} · 막힌 카드로 가기`}
            className="shrink-0 cursor-pointer rounded-full border-0 px-2 py-px text-[11px] font-semibold"
            style={{ color: TONE[r.status].ink, background: TONE[r.status].bg }}
          >
            {STATUS_WORD[r.status]}
          </button>
        ) : (
          <StatusPill status={r.status} />
        )}
      </span>
      {b && <BlockBox b={b} pid={pid} agents={agents} />}
      <button type="button" aria-expanded={open} onClick={toggle} className="flex w-full min-w-0 cursor-pointer flex-col gap-1.5 border-0 bg-transparent p-0 text-left">
        {r.summary ? (
          <span className="line-clamp-2 text-[12.5px] leading-snug text-ink-2">{r.summary}</span>
        ) : (
          r.status === "run" && <span className="text-[12px] text-ink-2">{lead?.progress?.note ?? "하는 중이에요"}</span>
        )}
        {lead?.stage === "running" && <EtaBar task={lead} all={all} />}
        <span className="flex items-center gap-1.5 text-[11px] text-ink-2">
          {!r.old && <span>{dayLabel(r.at)} {clock(r.at)}</span>}
          {r.old && <span>예전 일</span>}
          <span aria-hidden="true">·</span>
          <span>{open ? "접기" : "자세히"}</span>
        </span>
      </button>
      {open && (
        <div className="pt-2.5" style={{ borderTop: "1px solid var(--line)" }}>
          <Details r={r} agents={agents} />
        </div>
      )}
    </li>
  );
}

/** 묶음 제목: 이름 · 개수 */
function GroupTitle({ label, count }: { label: string; count: number }) {
  return (
    <span className="flex items-center gap-2 px-1 text-[12px] font-semibold text-ink-2">
      {label}
      <span className="rounded-full px-1.5 text-[11px] leading-[16px]" style={{ background: "var(--chip)" }}>
        {count}
      </span>
    </span>
  );
}

export function RequestHistory({ pid, chat, tasks, agents }: { pid: string; chat: ChatMsg[]; tasks: Task[]; agents: Agent[] }) {
  const [doneOpen, setDoneOpen] = useState(false);
  const list = requests(chat, tasks, agents);
  if (!list.length) return null;
  const { live, done } = split(list);
  return (
    <div aria-label="내가 시킨 일" className="flex min-w-0 flex-col gap-3">
      <section aria-label="진행 중" className="flex flex-col gap-1.5">
        <h3 className="m-0 flex items-center gap-2 px-1">
          <GroupTitle label="진행 중" count={live.length} />
          <span className="h-px flex-auto" style={{ background: "var(--line)" }} />
        </h3>
        {live.length ? (
          <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
            {live.map((r) => (
              <Item key={r.key} r={r} pid={pid} agents={agents} all={tasks} />
            ))}
          </ul>
        ) : (
          <p className="m-0 px-1 text-[12px] text-ink-2">지금 하는 일이 없어요.</p>
        )}
      </section>
      {done.length > 0 && (
        <section aria-label="적용됨" className="flex flex-col gap-1.5">
          <h3 className="m-0">
            <button
              type="button"
              aria-expanded={doneOpen}
              onClick={() => setDoneOpen(!doneOpen)}
              className="flex w-full cursor-pointer items-center gap-2 border-0 bg-transparent px-1 p-0 text-left"
            >
              <GroupTitle label={`적용됨 ${doneOpen ? "▾" : "▸"}`} count={done.length} />
              <span className="h-px flex-auto" style={{ background: "var(--line)" }} />
            </button>
          </h3>
          {doneOpen && (
            <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
              {done.map((r) => (
                <Item key={r.key} r={r} pid={pid} agents={agents} all={tasks} />
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
