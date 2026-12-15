// 팀 탭: 맨 위 '지금 일하는 팀원'의 실제 터미널(WorkingTerminals), 그 아래 '나를 기다려요'(얇은 줄 목록: 줄을 누르면 펼쳐진다),
// 진행 중(멈춘 일은 따로 표시하고 다시 시작), 맨 아래 접힌 '끝남'. 카드 전체를 누르면 자세히가 열린다.
// 적용하기·결과 보기·다시 시키기·치우기는 채팅으로 가지 않고 이 화면 안에서 한다. 답하기만 채팅으로 간다.
import { useState, type KeyboardEvent, type MouseEvent } from "react";
import { api, type Agent, type Project, type Task, type TeamSnapshot } from "../lib/api";
import { useApp } from "../store";
import { EtaBar } from "./EtaBar";
import { RestartButton } from "./RestartButton";
import { MergeActions } from "./MergeActions";
import { ResultLinks } from "./TaskResult";
import { WorkingTerminals } from "./WorkingTerminals";
import { catName } from "./critters/pixel/coats";
import { OVERDUE, eta, leading, steps } from "../lib/featureBoard";
import { useDismissed } from "../lib/crew";
import { isStale, requests, split, whenLabel, type Request, type Waiting } from "../lib/requestHistory";

type Mode = "live" | "done";

const ACT = "min-h-8 shrink-0 cursor-pointer rounded-full border-0 px-3.5 text-[12.5px] font-semibold";
const stop = (e: MouseEvent) => e.stopPropagation();
const WARN_BG = "color-mix(in srgb, var(--block) 10%, transparent)";
const WAIT_BTN: Record<Waiting["kind"], string> = { answer: "답하기", apply: "적용하기", result: "결과 보기" };
const WAIT_TAG: Record<Waiting["kind"], string> = { answer: "질문", apply: "적용 대기", result: "실패" };
/** 실패한 카드를 치운 표시 키: 같은 카드가 다시 실패하면(updatedAt 변경) 다시 보인다 */
const failKey = (pid: string, t: Task) => `fail:${pid}:${t.id}:${t.updatedAt}`;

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

/** 나를 기다려요 한 줄: 제목 · 태그 · 날짜 · 버튼 하나. 줄을 누르면 펼쳐서 자세히와 할 일을 본다 */
function WaitRow({ r, project, team, now }: { r: Request; project: Project; team: TeamSnapshot; now: number }) {
  const pid = project.id;
  const w = r.waiting!;
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const goChat = useApp((s) => s.goChat);
  const { dismiss } = useDismissed();
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      setOpen(!open);
    }
  };
  // 실패한 카드 다시 시키기: 같은 카드에 이어서 한 번 더 시키고, 목록에서는 치운다
  const redo = async () => {
    setBusy(true);
    setErr(null);
    try {
      await api.followUp(pid, w.task.id, `${w.task.title} 다시 해 주세요`);
      dismiss(failKey(pid, w.task));
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const act = () => (w.kind === "answer" ? goChat(pid, w.task.id) : setOpen(true));

  return (
    <li className="min-w-0">
      <div
        role="button"
        tabIndex={0}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        onKeyDown={onKey}
        className="flex min-w-0 cursor-pointer items-center gap-2.5 rounded-lg px-3 py-2"
        style={{ background: "var(--glass2)", boxShadow: open ? "0 0 0 2px var(--amber)" : "var(--shadow-sm)" }}
      >
        <span className="line-clamp-1 min-w-0 flex-auto text-[13px] font-semibold">{r.title}</span>
        <Badge label={WAIT_TAG[w.kind]} tone="warn" />
        <span className="shrink-0 text-[11.5px] text-ink-2">{whenLabel(r.at, now)}</span>
        <button type="button" onClick={(e) => (stop(e), act())} className={`${ACT} min-h-7 px-3`} style={{ background: "var(--block)", color: "#fff" }}>
          {WAIT_BTN[w.kind]}
        </button>
      </div>
      {open && (
        <div onClick={stop} className="flex flex-col gap-2.5 px-3 pt-2 pb-3 select-text">
          <span className="rounded-lg px-2.5 py-1.5 text-[12.5px] leading-snug font-semibold break-words" style={{ background: WARN_BG, color: "var(--block-ink)" }}>
            {w.line}
          </span>
          {w.kind === "result" && r.block?.reason && <span className="text-[12.5px] leading-snug break-words">{r.block.reason}</span>}
          {w.kind === "apply" && <MergeActions project={project} task={w.task} />}
          {w.kind === "result" && (
            <>
              <ResultLinks project={project} team={team} task={w.task} />
              <div className="flex flex-wrap items-center gap-1.5">
                <button type="button" disabled={busy} onClick={redo} className={ACT} style={{ background: "var(--chip)", color: "var(--text)" }}>
                  {busy ? "보내는 중" : "다시 시키기"}
                </button>
                <button type="button" onClick={() => dismiss(failKey(pid, w.task))} className={ACT} style={{ background: "var(--chip)", color: "var(--text)" }}>
                  치우기
                </button>
              </div>
              {err && <span className="text-[12px] break-words" style={{ color: "var(--block-ink)" }}>{err}</span>}
            </>
          )}
          <Details r={r} agents={team.agents} />
        </div>
      )}
    </li>
  );
}

/** 요청 한 장(진행 중·끝남). 카드 전체를 누르면 자세히가 열린다 (안의 버튼은 펼치지 않는다) */
function Card({ r, project, team, now, mode }: { r: Request; project: Project; team: TeamSnapshot; now: number; mode: Mode }) {
  const pid = project.id;
  const agents = team.agents;
  const all = team.tasks;
  const [open, setOpen] = useState(false);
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

  const badge = stale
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

export function RequestHistory({ project, team }: { project: Project; team: TeamSnapshot }) {
  const pid = project.id;
  const [doneOpen, setDoneOpen] = useState(false);
  const { has: isDismissed } = useDismissed();
  const now = Date.now();
  // 치운 실패 카드는 나를 기다려요에서 빠지고 끝남으로 간다
  const list = requests(team.chat, team.tasks, team.agents).map((r): Request =>
    r.waiting?.kind === "result" && isDismissed(failKey(pid, r.waiting.task)) ? { ...r, waiting: null, status: "done" } : r,
  );
  const { waiting, live, done } = split(list);
  return (
    <div aria-label="내가 시킨 일" className="flex min-w-0 flex-col gap-4">
      <WorkingTerminals project={project} team={team} />
      {waiting.length > 0 && (
        <section aria-label="나를 기다려요" className="flex flex-col gap-1.5">
          <h3 className="m-0 flex items-center gap-2 px-1">
            <GroupTitle label="나를 기다려요" count={waiting.length} />
            <span className="h-px flex-auto" style={{ background: "var(--line)" }} />
          </h3>
          <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
            {waiting.map((r) => (
              <WaitRow key={r.key} r={r} project={project} team={team} now={now} />
            ))}
          </ul>
        </section>
      )}
      {list.length > 0 && (
        <section aria-label="진행 중" className="flex flex-col gap-1.5">
          <h3 className="m-0 flex items-center gap-2 px-1">
            <GroupTitle label="진행 중" count={live.length} />
            <span className="h-px flex-auto" style={{ background: "var(--line)" }} />
          </h3>
          {live.length ? (
            <ul className={LIST}>
              {live.map((r) => (
                <Card key={r.key} r={r} project={project} team={team} now={now} mode="live" />
              ))}
            </ul>
          ) : (
            <p className="m-0 px-1 text-[12px] text-ink-2">지금 하는 일이 없어요.</p>
          )}
        </section>
      )}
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
                <Card key={r.key} r={r} project={project} team={team} now={now} mode="done" />
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
