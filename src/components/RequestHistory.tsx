// 팀 탭: '내가 시킨 일'. 맨 위 '나를 기다려요'(내 답·적용·결과 확인이 필요한 일, 할 일 한 줄과 버튼),
// 그 아래 '진행 중'(멈춘 일은 따로 표시하고 다시 시작), 맨 아래 접힌 '끝남'. 카드 전체를 누르면 자세히가 열린다.
// 제목은 일의 짧은 이름, 내가 한 말은 작은 글씨 한 줄, 상태는 가장 최근 한 문장 (조각을 이어 붙이지 않는다).
// 답·적용·결과는 여기서 직접 하지 않고 그 카드(채팅)로 간다.
import { useState, type KeyboardEvent, type MouseEvent } from "react";
import type { Agent, ChatMsg, Task } from "../lib/api";
import { useApp } from "../store";
import { EtaBar } from "./EtaBar";
import { RestartButton } from "./RestartButton";
import { catName } from "./critters/pixel/coats";
import { OVERDUE, eta, leading, steps } from "../lib/featureBoard";
import { isStale, requests, split, whenLabel, type Request, type Waiting } from "../lib/requestHistory";

type Mode = "wait" | "live" | "done";

const ACT = "min-h-8 shrink-0 cursor-pointer rounded-full border-0 px-3.5 text-[12.5px] font-semibold";
const stop = (e: MouseEvent) => e.stopPropagation();
const WARN_BG = "color-mix(in srgb, var(--block) 10%, transparent)";
const WAIT_BTN: Record<Waiting["kind"], string> = { answer: "답하기", apply: "적용하기", result: "결과 보기" };
const WAIT_TAG: Record<Waiting["kind"], string> = { answer: "질문", apply: "적용 대기", result: "실패" };

/** 상태 표지: 주의(막힘·멈춤·기다림) / 진행 / 끝남 */
function Badge({ label, tone }: { label: string; tone: "warn" | "run" | "done" }) {
  const style =
    tone === "warn"
      ? { color: "var(--block-ink)", background: "color-mix(in srgb, var(--block) 14%, transparent)" }
      : tone === "run"
        ? { color: "var(--text)", background: "var(--chip)" }
        : { color: "var(--text2)", border: "1px solid var(--line)" };
  return (
    <span className="shrink-0 rounded-full px-2 py-px text-[11px] font-semibold" style={style}>
      {label}
    </span>
  );
}

const day = (ms: number) => {
  const d = new Date(ms);
  return `${d.getMonth() + 1}/${d.getDate()}`;
};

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

/** 멈춘 일 또는 막힌 일: 무슨 상태인지 한 줄과 다시 시작 (멈춘 팀원이 없으면 총괄에게 묻기) */
function Recover({ pid, task, who, label }: { pid: string; task: Task; who: Agent | undefined; label: string }) {
  const goChat = useApp((s) => s.goChat);
  return (
    <div onClick={stop} className="flex min-w-0 flex-col gap-2 rounded-lg px-2.5 py-2" style={{ background: WARN_BG }}>
      <span className="text-[12.5px] leading-snug font-semibold break-words" style={{ color: "var(--block-ink)" }}>
        {label}
      </span>
      <div className="flex flex-wrap items-center gap-1.5">
        {who ? (
          <RestartButton projectId={pid} agentId={who.id} name={catName(who)} />
        ) : (
          <button type="button" onClick={() => goChat(pid, task.id, `${task.id} 왜 멈췄어?`)} className={ACT} style={{ background: "var(--block)", color: "#fff" }}>
            총괄에게 물어보기
          </button>
        )}
      </div>
    </div>
  );
}

const whoOf = (t: Task, agents: Agent[]) => agents.find((a) => a.id === t.assignee) ?? agents.find((a) => a.role !== "lead" && a.taskId === t.id);

/** 요청 한 장. 카드 전체를 누르면 자세히가 열린다 (안의 버튼은 펼치지 않는다) */
function Card({ r, pid, agents, all, now, mode }: { r: Request; pid: string; agents: Agent[]; all: Task[]; now: number; mode: Mode }) {
  const [open, setOpen] = useState(false);
  const goChat = useApp((s) => s.goChat);
  const w = mode === "wait" ? r.waiting : null;
  const stale = mode === "live" && isStale(r, now);
  const stuck = mode === "live" && !stale && r.block && !r.waiting ? r.block : null;
  const lead = mode === "live" && r.status === "run" && r.cards.length ? leading({ key: r.key, title: r.said, cards: r.cards, last: r.at, now: true }, agents) : undefined;
  // 퍼센트를 팀원이 직접 알렸고 시간으로 짐작한 값이 아닐 때만 막대를 보인다
  const trusted = (() => {
    if (!lead || stale) return false;
    const e = eta(lead, all, now);
    return !!e && e.percent != null && !e.guess && e.left !== OVERDUE && e.left !== "예상 중";
  })();
  const note = lead?.progress?.note ?? null;
  // 상태 한 문장: 결과가 있으면 결과, 없으면 지금 하는 일 한마디
  const status = r.summary ?? (mode === "done" ? "끝났어요" : mode === "live" && !stale && !stuck && r.status === "run" ? (note ?? "하는 중이에요") : null);

  const badge = w
    ? { label: WAIT_TAG[w.kind], tone: "warn" as const }
    : stale
      ? { label: "멈춘 것 같아요", tone: "warn" as const }
      : stuck
        ? { label: "막힘", tone: "warn" as const }
        : mode === "done"
          ? { label: "끝남", tone: "done" as const }
          : { label: "진행 중", tone: "run" as const };

  const toggle = () => setOpen(!open);
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      toggle();
    }
  };
  const anchors = r.cards.map((t) => `task:${pid}:${t.id} report:${pid}:${t.id}`).join(" ") || undefined;

  return (
    <li className="min-w-0">
      <div
        role="button"
        tabIndex={0}
        aria-expanded={open}
        data-critter-anchor={anchors}
        onClick={toggle}
        onKeyDown={onKey}
        className="flex min-w-0 cursor-pointer flex-col gap-2 rounded-xl px-3.5 py-3"
        style={{ background: "var(--glass2)", boxShadow: open ? "0 0 0 2px var(--amber)" : "var(--shadow-sm)" }}
      >
        <span className="flex min-w-0 items-start gap-2">
          <span className="line-clamp-1 min-w-0 flex-auto text-[13.5px] leading-snug font-semibold">{r.title}</span>
          <Badge {...badge} />
        </span>
        {r.said.trim() !== r.title.trim() && <span className="line-clamp-1 text-[11.5px] text-ink-2">“{r.said.trim()}”</span>}

        {w && (
          <span className="rounded-lg px-2.5 py-1.5 text-[12.5px] leading-snug font-semibold break-words" style={{ background: WARN_BG, color: "var(--block-ink)" }}>
            {w.line}
          </span>
        )}
        {status && <span className="line-clamp-2 text-[12.5px] leading-snug text-ink-2">{status}</span>}

        {stale && <Recover pid={pid} task={lead ?? r.cards[0]} who={whoOf(lead ?? r.cards[0], agents)} label={`멈춘 것 같아요 · 마지막 소식 ${whenLabel(r.lastAt, now)}`} />}
        {stuck && (
          <Recover
            pid={pid}
            task={stuck.task}
            who={stuck.stuckId ? agents.find((a) => a.id === stuck.stuckId) : undefined}
            label={stuck.reason ? `막혔어요 · ${stuck.reason}` : "막혔어요"}
          />
        )}
        {w && (
          <div onClick={stop} className="flex flex-wrap items-center gap-1.5">
            <button type="button" onClick={() => goChat(pid, w.task.id)} className={ACT} style={{ background: "var(--block)", color: "#fff" }}>
              {WAIT_BTN[w.kind]}
            </button>
          </div>
        )}
        {lead?.stage === "running" && trusted && <EtaBar task={lead} all={all} />}

        <span className="flex items-center gap-1.5 text-[11.5px] text-ink-2">
          <span>{whenLabel(r.at, now)}</span>
          <span aria-hidden="true">·</span>
          <span className="text-[12.5px] font-semibold text-ink">{open ? "접기" : "자세히"}</span>
        </span>

        {open && (
          <div onClick={stop} className="pt-2.5 select-text" style={{ borderTop: "1px solid var(--line)" }}>
            <Details r={r} agents={agents} />
          </div>
        )}
      </div>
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

const LIST = "m-0 grid list-none grid-cols-1 gap-2 p-0 xl:grid-cols-2";

export function RequestHistory({ pid, chat, tasks, agents }: { pid: string; chat: ChatMsg[]; tasks: Task[]; agents: Agent[] }) {
  const [doneOpen, setDoneOpen] = useState(false);
  const now = Date.now();
  const list = requests(chat, tasks, agents);
  if (!list.length) return null;
  const { waiting, live, done } = split(list);
  return (
    <div aria-label="내가 시킨 일" className="flex min-w-0 flex-col gap-4">
      {waiting.length > 0 && (
        <section aria-label="나를 기다려요" className="flex flex-col gap-1.5">
          <h3 className="m-0 flex items-center gap-2 px-1">
            <GroupTitle label="나를 기다려요" count={waiting.length} />
            <span className="h-px flex-auto" style={{ background: "var(--line)" }} />
          </h3>
          <ul className={LIST}>
            {waiting.map((r) => (
              <Card key={r.key} r={r} pid={pid} agents={agents} all={tasks} now={now} mode="wait" />
            ))}
          </ul>
        </section>
      )}
      <section aria-label="진행 중" className="flex flex-col gap-1.5">
        <h3 className="m-0 flex items-center gap-2 px-1">
          <GroupTitle label="진행 중" count={live.length} />
          <span className="h-px flex-auto" style={{ background: "var(--line)" }} />
        </h3>
        {live.length ? (
          <ul className={LIST}>
            {live.map((r) => (
              <Card key={r.key} r={r} pid={pid} agents={agents} all={tasks} now={now} mode="live" />
            ))}
          </ul>
        ) : (
          <p className="m-0 px-1 text-[12px] text-ink-2">지금 하는 일이 없어요.</p>
        )}
      </section>
      {done.length > 0 && (
        <section aria-label="끝남" className="flex flex-col gap-1.5">
          <h3 className="m-0">
            <button
              type="button"
              aria-expanded={doneOpen}
              onClick={() => setDoneOpen(!doneOpen)}
              className="flex w-full cursor-pointer items-center gap-2 border-0 bg-transparent p-0 px-1 text-left"
            >
              <GroupTitle label={`끝남 ${doneOpen ? "▾" : "▸"}`} count={done.length} />
              <span className="h-px flex-auto" style={{ background: "var(--line)" }} />
            </button>
          </h3>
          {doneOpen && (
            <ul className={LIST}>
              {done.map((r) => (
                <Card key={r.key} r={r} pid={pid} agents={agents} all={tasks} now={now} mode="done" />
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
