// 작업 보드: who is doing what, as a tree of who handed work to whom — each team's 총괄 on top, its
// 팀장 (and the 작업자 it gave cards to directly) under it, and under each 팀장 the 작업자 it asked,
// each with the card they hold. (The work itself, with results, is in the report feed.)
// Below: 진행 기록 — the finished cards (each opens its results and 이어서 시키기) and one merged progress log.
import { useState, type ReactNode } from "react";
import { useApp, useBoardTeams, waitsForMe } from "../store";
import type { Agent, Project, Role, Task, TeamSnapshot } from "../lib/api";
import { clock } from "../data/types";
import { modelLabel } from "../data/models";
import { ChevronDown } from "./icons";
import { currentCard, finishedCrew, isBroken, liveCrew, useDismissed, waitingWord } from "../lib/crew";
import { isStale, supersededIds, waiterOf, type Waiter } from "../lib/boardFlow";
import { MergeActions, MergeAllButton, redoOf } from "./MergeActions";
import { RestartButton } from "./RestartButton";
import { ResultLinks, ResultWindow } from "./TaskResult";
import { FailPill } from "./ReportFold";
import { EtaBar } from "./EtaBar";
import { TeamUsageBox } from "./TokenUse";
import { catName, givenName } from "./critters/pixel/coats";

const FLOORS: { role: Role; name: string }[] = [
  { role: "lead", name: "총괄" },
  { role: "mgr", name: "팀장" },
  { role: "worker", name: "작업자" },
];

const WORD: Record<string, string> = { queued: "대기", running: "진행 중", review: "적용 대기", done: "완료", failed: "실패" };

/** What a member is on, in plain words; only problems get color. */
function stateOf(a: Agent, team: TeamSnapshot, auto = false): { task: Task | undefined; word: string; problem: boolean; waiter?: Waiter } {
  // its card now (a card that is already over is not shown next to a member still at work)
  const task = currentCard(team, a);
  if (a.restSince) return { task: undefined, word: "휴게실", problem: false };
  if (isBroken(a, team.tasks)) return { task, word: "고장", problem: true };
  const wait = waitingWord(a, team);
  if (wait) return { task, word: wait, problem: false };
  if (a.status === "block") return { task, word: "막힘", problem: true };
  if (task?.stage === "failed") return { task, word: "실패", problem: true };
  if (a.role === "lead") return { task, word: a.status === "work" ? "지시를 나누는 중" : a.status === "off" ? "퇴근" : "지시를 기다려요", problem: false };
  if (task?.stage === "review") {
    // a report: 나 (the user decides) or 총괄 (it applies the card itself)
    const waiter = waiterOf(task, auto);
    return { task, word: waiter === "me" ? "보고함" : "총괄이 적용하는 중", problem: false, waiter };
  }
  if (task) return { task, word: WORD[task.stage], problem: false };
  return { task, word: a.status === "done" ? "끝남" : a.status === "work" ? "작업 중" : "대기", problem: false };
}

function MemberRow({ a, team, project, multi, tree }: { a: Agent; team: TeamSnapshot; project: Project; multi: boolean; tree?: boolean }) {
  const openIn = useApp((s) => s.openIn);
  const st = stateOf(a, team, project.team.autoMerge);
  // a card nobody needs to look at yet fades; only 나를 기다리는 카드 stands out
  const quiet = !!st.task && !st.problem && st.waiter !== undefined && st.waiter !== "me";
  const waiting = a.role === "lead" ? team.chat.filter(waitsForMe).length : 0;
  // 팀이 여럿이면 총괄 줄이 팀 제목이다: 제목은 팀 이름 그대로, 지어 준 고양이 이름은 그 옆에 따로 적는다
  const isTitle = a.role === "lead" && multi;
  const leadName = isTitle ? givenName(a) : undefined;
  const broken = isBroken(a, team.tasks);
  const row = (
    <button
      data-critter-anchor={`member:${project.id}:${a.id}${st.task ? ` task:${project.id}:${st.task.id}` : ""}`}
      onClick={() => openIn(project.id, { name: "agent", id: a.id })}
      title={`${catName(a)} 작업 화면 · ${modelLabel(a.model)}`}
      className="flex min-h-8 w-full items-center gap-2 rounded-lg border-0 bg-transparent px-2 text-left text-[12.5px] hover:bg-[var(--chip)]"
      style={quiet ? { opacity: 0.6 } : undefined}
    >
      {/* in the tree the indent already takes width, so the name takes only what it needs */}
      <span className={`${tree ? "max-w-[68px]" : "w-[68px]"} shrink-0 truncate font-medium`}>{isTitle ? project.name : catName(a)}</span>
      <span className="flex min-w-0 flex-auto items-baseline gap-1.5 text-ink-2">
        {leadName && <span className="shrink-0">{leadName}</span>}
        {st.task && <span className="shrink-0 font-mono text-[11px] font-semibold text-[var(--text)]">{st.task.id}</span>}
        <span className="truncate">{st.task ? st.task.title : a.role === "lead" ? "" : (a.lastNote ?? "")}</span>
      </span>
      {waiting > 0 && (
        <span aria-label={`답해야 할 일 ${waiting}건`} className="shrink-0 rounded-full px-1.5 text-[10.5px] leading-[16px] font-semibold" style={{ background: "var(--block)", color: "#fff" }}>
          {waiting}
        </span>
      )}
      <span className="shrink-0 text-right text-[11.5px] font-medium" style={{ color: st.problem ? "var(--block-ink)" : "var(--text2)" }}>
        {st.word}
      </span>
    </button>
  );
  // a card at work: a thin bar with how far along it is and the time left
  const bar = a.role !== "lead" && !a.restSince && st.task?.stage === "running" && <EtaBar task={st.task} all={team.tasks} className="pr-2 pb-1 pl-2" />;
  if (!broken && !bar) return row;
  // why, and 다시 시작, under the row (a button can't sit inside the row, itself a button)
  return (
    <div className="flex min-w-0 flex-col">
      {row}
      {bar}
      {broken && (
        <div className="flex min-w-0 items-center gap-2 pb-1 pl-2">
          <span className="line-clamp-2 min-w-0 flex-auto text-[11.5px] leading-snug" style={{ color: "var(--block-ink)" }} title={a.stuck ?? undefined}>
            {a.stuck}
          </span>
          <RestartButton projectId={project.id} agentId={a.id} name={catName(a)} />
        </div>
      )}
    </div>
  );
}

/** The 총괄 line with its [없애기]: asks once, then clocks the team out (same as the 팀 퇴근 button). */
function LeadRow({ project, team, children }: { project: Project; team: TeamSnapshot; children: ReactNode }) {
  const stopTeam = useApp((s) => s.stopTeam);
  const [asking, setAsking] = useState(false);
  const running = team.tasks.filter((t) => t.stage === "running").length;
  const teamName = project.name.endsWith("팀") ? project.name : `${project.name}팀`;
  const btn = "min-h-7 shrink-0 cursor-pointer rounded-full border-0 px-2.5 text-[11.5px]";
  return (
    <div className="flex min-w-0 flex-col">
      <div className="flex min-w-0 items-start gap-1">
        <div className="min-w-0 flex-auto">{children}</div>
        <button onClick={() => setAsking((v) => !v)} aria-expanded={asking} aria-label={`${teamName} 총괄 없애기`} title="이 팀 총괄 끄기" className={`${btn} mt-0.5 text-ink-2`} style={{ background: "var(--chip)" }}>
          없애기
        </button>
      </div>
      {asking && (
        <div role="alertdialog" aria-label={`${teamName} 총괄 끄기 확인`} className="mx-2 my-1 flex flex-col gap-1.5 rounded-lg px-2.5 py-2 text-[12.5px]" style={{ background: "var(--glass2)" }}>
          <span>
            {teamName} 총괄을 끌까요?{running > 0 && ` 진행 중인 일 ${running}개도 멈춰요`}
          </span>
          <div className="flex justify-end gap-1.5">
            <button onClick={() => setAsking(false)} className={`${btn} text-ink-2`} style={{ background: "var(--chip)" }}>
              취소
            </button>
            <button
              onClick={() => (setAsking(false), void stopTeam(project.id))}
              className={`${btn} font-semibold`}
              style={{ background: "var(--block)", color: "#fff" }}
            >
              끄기
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

type TreeNode = { a: Agent; kids: Agent[] };

/**
 * The members at work as a tree. A 작업자 hangs under the 팀장 who asked for its card (no card: the
 * one who brought it in), everyone else right under the 총괄. A 팀장 whose 작업자 are still at work
 * stays in the tree even when idle or finished itself.
 */
function teamTree(team: TeamSnapshot, active: Agent[]) {
  const nodes = new Map<string, TreeNode>();
  const nodeOf = (a: Agent) => {
    let n = nodes.get(a.id);
    if (!n) nodes.set(a.id, (n = { a, kids: [] }));
    return n;
  };
  active.filter((a) => a.role === "mgr").forEach(nodeOf);
  for (const a of active.filter((x) => x.role === "worker")) {
    const by = currentCard(team, a)?.requestedBy ?? a.parentId;
    const boss = team.agents.find((x) => x.id === by && x.role === "mgr");
    if (boss) nodeOf(boss).kids.push(a);
    else nodeOf(a);
  }
  // 팀장 first, then the 작업자 the 총괄 asked directly
  const children = [...nodes.values()].sort((x, y) => Number(x.a.role !== "mgr") - Number(y.a.role !== "mgr") || x.a.name.localeCompare(y.a.name, "ko"));
  const lead = active.find((a) => a.role === "lead");
  const ids = new Set([...(lead ? [lead] : []), ...children.flatMap((n) => [n.a, ...n.kids])].map((a) => a.id));
  return { lead, children, ids };
}

/** One child in the tree: the connector line from its parent, then its row (and its own children). */
function Branch({ last, children }: { last: boolean; children: ReactNode }) {
  return (
    <li className="relative min-w-0 pl-2.5">
      {/* rows are 32px tall, so the elbow sits at 16px; the last child's line stops there */}
      <span aria-hidden className="absolute top-0 left-0 w-px bg-[var(--text2)] opacity-35" style={{ height: last ? 16 : "100%" }} />
      <span aria-hidden className="absolute top-4 left-0 h-px w-2.5 bg-[var(--text2)] opacity-35" />
      {children}
    </li>
  );
}

const TREE_LIST = "m-0 ml-3.5 flex list-none flex-col p-0";

/** Every shown team's people as a tree, and one merged progress log. */
const reportKey = (pid: string, t: { id: string; updatedAt: number }) => `report:${pid}:${t.id}:${t.updatedAt}`; // 새로 보고되면(updatedAt 변경) 키가 달라져 다시 보인다

export function TaskBoard() {
  const openIn = useApp((s) => s.openIn);
  // teams whose 총괄 went home (off) stay out of the whole board, counts included
  const shown = useBoardTeams();
  const multi = shown.length > 1;
  const [logOpen, setLogOpen] = useState(false);
  const [logTab, setLogTab] = useState<"cards" | "log">("cards");
  // the finished card whose window is open
  const [opened, setOpened] = useState<{ pid: string; id: string } | null>(null);
  const [doneOpen, setDoneOpen] = useState(false);
  const [queueOpen, setQueueOpen] = useState(false);
  const { has: isDismissed, dismiss } = useDismissed();
  // 팀장 lines the user folded (open by default)
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  const toggleFold = (key: string) =>
    setFolded((prev) => {
      const next = new Set(prev);
      if (!next.delete(key)) next.add(key);
      return next;
    });

  const tasks = shown.flatMap(({ team }) => team.tasks);
  const count = (stage: string) => tasks.filter((t) => t.stage === stage).length;
  // finished 팀장·작업자 are folded into one line below; the 총괄 always stays on top
  // one rule for "who is on the team" (lib/crew): the same people the office and the team tabs show
  const members = (team: TeamSnapshot, role: Role) => liveCrew(team, { withLead: true }).filter((a) => a.role === role);
  // only who is at work (or the 총괄) shows by default; idle and finished members fold into one line
  const isActive = (a: Agent, team: TeamSnapshot) => a.role === "lead" || isBroken(a, team.tasks) || a.status === "work" || a.status === "block" || (!a.restSince && !!currentCard(team, a));
  const crewOf = (team: TeamSnapshot) => FLOORS.flatMap((f) => members(team, f.role));
  const trees = shown.map(({ project, team }) => ({ project, team, ...teamTree(team, crewOf(team).filter((a) => isActive(a, team))) }));
  const activeN = trees.reduce((k, t) => k + t.ids.size, 0);
  // whoever is already in the tree isn't listed again below
  const doneGroups = trees
    .map(({ project, team, ids }) => ({ project, team, list: [...crewOf(team).filter((a) => !isActive(a, team)), ...finishedCrew(team)].filter((a) => !ids.has(a.id)) }))
    .filter((g) => g.list.length);
  const doneN = doneGroups.reduce((k, g) => k + g.list.length, 0);
  // reports waiting in the 보고함: each one can be applied (적용하기) or closed (완료) right here
  // a report whose card was taken over by a follow-up ("다시 하기") is not listed here: the new card carries it
  // who it waits on: 나 → 보고함 (the user decides); 총괄 → one quiet line (it applies the card itself)
  const reviewing = shown.flatMap(({ project, team }) => {
    const superseded = supersededIds(team.tasks);
    return team.tasks
      .filter((t) => t.stage === "review" && !superseded.has(t.id) && !isDismissed(reportKey(project.id, t)))
      .map((t) => ({ t, project, waiter: waiterOf(t, project.team.autoMerge) }));
  });
  const reports = reviewing.filter((r) => r.waiter === "me");
  const leadApplying = reviewing.filter((r) => r.waiter === "lead");
  const nowMs = Date.now();
  const staleLead = leadApplying.filter((r) => isStale(r.t, nowMs));
  const unassigned = shown.flatMap(({ project, team }) => team.tasks.filter((t) => t.stage === "queued").map((t) => ({ t, project, team })));
  const events = shown
    .flatMap(({ project, team }) => team.events.map((e) => ({ ...e, project })))
    .sort((a, b) => b.at - a.at)
    .slice(0, 150);
  const finished = shown
    .flatMap(({ project, team }) => team.tasks.filter((t) => t.stage === "done" || t.stage === "failed").map((t) => ({ t, project })))
    .sort((a, b) => b.t.updatedAt - a.t.updatedAt);
  const openedIn = opened && shown.find((x) => x.project.id === opened.pid);
  const openedTask = openedIn?.team.tasks.find((t) => t.id === opened!.id);

  return (
    <section aria-label="작업 보드" className="glass flex max-w-[360px] min-w-0 flex-[1_1_330px] flex-col overflow-hidden rounded-2xl">
      <div className="flex flex-col gap-1 px-4 pt-3.5 pb-2">
        <h2 className="m-0 text-sm font-semibold">작업 보드</h2>
        <span className="text-[11.5px] text-ink-2">
          진행 <b className="font-semibold text-[var(--text)]">{count("running")}</b>
          {reports.length > 0 && (
            <>
              {" "}· <b className="font-semibold" style={{ color: "var(--block-ink)" }}>적용 대기 {reports.length}</b>
            </>
          )}
          {leadApplying.length > 0 && reports.length === 0 && <span className="text-ink-2"> · 총괄 적용 {leadApplying.length}</span>}
          {count("queued") > 0 && <> · 대기 {count("queued")}</>}
        </span>
      </div>

      <div className="flex min-h-0 flex-auto flex-col overflow-y-auto px-2 pb-3">
        {shown.length === 0 && <span className="px-2 py-3 text-[12px] text-ink-2">출근한 팀이 없어요</span>}

        {reports.length > 0 && (
          <div className="flex flex-col gap-1.5 py-2">
            <span className="px-2 pb-0.5 text-[11.5px] font-semibold text-ink-2">
              보고함 <span className="font-normal">{reports.length}</span>
            </span>
            {reports.length > 1 && (
              <button
                onClick={() => reports.forEach(({ t, project }) => dismiss(reportKey(project.id, t)))}
                title="적용하지 않고 목록에서만 치워요 (카드는 그대로)"
                className="mx-2 min-h-7 self-start rounded-full border-0 px-3 text-[12px] text-ink-2 hover:bg-[var(--chip)]"
                style={{ background: "var(--chip)" }}
              >
                모두 치우기 ({reports.length}장)
              </button>
            )}
            {[...new Set(reports.map((r) => r.project))].map((p) => (
              <MergeAllButton key={p.id} project={p} tasks={reports.filter((r) => r.project === p && !redoOf(shown.find((x) => x.project.id === p.id)!.team.tasks, r.t.id)).map((r) => r.t)} />
            ))}
            {reports.map(({ t, project }) => (
              <div key={`${project.id}-${t.id}`} className="flex flex-col gap-1 rounded-lg px-2 py-1.5" style={{ background: "var(--glass2)" }}>
                <span className="flex min-w-0 items-baseline gap-2 text-[12.5px]">
                  <span className="shrink-0 font-mono text-[11px] font-semibold">{t.id}</span>
                  <span className="min-w-0 flex-auto truncate">{t.title}</span>
                  {multi && <span className="max-w-[90px] shrink-0 truncate text-[11px] text-ink-2">{project.name}</span>}
                  <button onClick={() => dismiss(reportKey(project.id, t))} aria-label="보고함에서 치우기" title="적용하지 않고 목록에서만 치워요 (카드는 그대로)" className="size-5 shrink-0 cursor-pointer self-center rounded border-0 bg-transparent p-0 text-[12px] leading-none text-ink-2 hover:bg-[var(--chip)]">
                    ✕
                  </button>
                </span>
                <MergeActions project={project} task={t} />
                <ResultLinks project={project} team={shown.find((x) => x.project.id === project.id)!.team} task={t} />
              </div>
            ))}
          </div>
        )}

        {leadApplying.length > 0 && (
          <div
            className="flex min-w-0 items-center gap-2 px-2 py-1 text-[11.5px] text-ink-2"
            title={leadApplying.map(({ t }) => `${t.id} ${t.title}`).join("\n")}
          >
            <span className="min-w-0 flex-auto truncate">총괄이 적용하는 중 · {leadApplying.length}장</span>
            {staleLead.length > 0 && (
              <button
                onClick={() => staleLead.forEach(({ t, project }) => dismiss(reportKey(project.id, t)))}
                title="10분 넘게 총괄 적용을 기다려요. 목록에서만 치워요 (카드는 그대로)"
                className="min-h-6 shrink-0 cursor-pointer rounded-full border-0 px-2.5 text-[11.5px] text-ink-2 hover:bg-[var(--chip)]"
                style={{ background: "var(--chip)" }}
              >
                정리하기 ({staleLead.length})
              </button>
            )}
          </div>
        )}

        {shown.length > 0 && (
          <div className="flex flex-col gap-0.5 py-2" style={{ borderTop: reports.length ? "1px solid var(--line)" : undefined }}>
            <span className="px-2 pb-0.5 text-[11.5px] font-semibold text-ink-2">
              지금 하는 일 <span className="font-normal">{activeN}</span>
            </span>
            {trees.map(({ project, team, lead, children }) => {
              const row = (a: Agent) => <MemberRow a={a} team={team} project={project} multi={multi} tree />;
              return (
                <div key={project.id} className="flex min-w-0 flex-col">
                  {lead ? (
                    <LeadRow project={project} team={team}>
                      {row(lead)}
                    </LeadRow>
                  ) : (
                    multi && <span className="px-2 pt-1 text-[11px] text-ink-2">{project.name}</span>
                  )}
                  <ul aria-label={`${project.name} 맡긴 일`} className={TREE_LIST}>
                    {children.map(({ a, kids }, i) => {
                      const key = `${project.id}:${a.id}`;
                      const open = !folded.has(key);
                      // a folded line still tells when someone under it is in trouble
                      const trouble = !open && kids.some((k) => stateOf(k, team).problem);
                      return (
                        <Branch key={a.id} last={i === children.length - 1}>
                          {kids.length === 0 ? (
                            row(a)
                          ) : (
                            <>
                              <div className="flex min-w-0 items-center">
                                <div className="min-w-0 flex-auto">{row(a)}</div>
                                <button
                                  onClick={() => toggleFold(key)}
                                  aria-expanded={open}
                                  aria-label={`${catName(a)}에게 딸린 작업자 ${kids.length}명 ${open ? "접기" : "펼치기"}${trouble ? " (문제 있음)" : ""}`}
                                  title={open ? "접기" : "펼치기"}
                                  className="flex h-8 shrink-0 cursor-pointer items-center gap-0.5 rounded-lg border-0 bg-transparent px-1 text-[11px] text-ink-2 hover:bg-[var(--chip)]"
                                  style={trouble ? { color: "var(--block-ink)", fontWeight: 600 } : undefined}
                                >
                                  {!open && <span>{trouble ? "문제 · " : ""}{kids.length}명</span>}
                                  <ChevronDown size={13} style={{ transform: open ? undefined : "rotate(-90deg)", transition: "transform 160ms" }} />
                                </button>
                              </div>
                              {open && (
                                <ul className={TREE_LIST}>
                                  {kids.map((k, j) => (
                                    <Branch key={k.id} last={j === kids.length - 1}>
                                      {row(k)}
                                    </Branch>
                                  ))}
                                </ul>
                              )}
                            </>
                          )}
                        </Branch>
                      );
                    })}
                  </ul>
                </div>
              );
            })}
          </div>
        )}

        {doneN > 0 && (
          <div className="flex flex-col gap-0.5 py-2" style={{ borderTop: "1px solid var(--line)" }}>
            <button
              onClick={() => setDoneOpen((v) => !v)}
              aria-expanded={doneOpen}
              className="flex min-h-8 w-full items-center gap-2 rounded-lg border-0 bg-transparent px-2 text-left text-[12px] text-ink-2 hover:bg-[var(--chip)]"
            >
              쉬는·끝난 팀원 {doneN}명
              <ChevronDown size={13} className="ml-auto" style={{ transform: doneOpen ? undefined : "rotate(-90deg)", transition: "transform 160ms" }} />
            </button>
            {doneOpen &&
              doneGroups.map((g) => (
                <div key={g.project.id} className="flex flex-col">
                  {multi && <span className="px-2 pt-1 text-[11px] text-ink-2">{g.project.name}</span>}
                  {g.list.map((a) => (
                    <MemberRow key={a.id} a={a} team={g.team} project={g.project} multi={multi} />
                  ))}
                </div>
              ))}
          </div>
        )}

        {unassigned.length > 0 && (
          <div className="flex flex-col gap-0.5 py-2" style={{ borderTop: "1px solid var(--line)" }}>
            <button onClick={() => setQueueOpen((v) => !v)} aria-expanded={queueOpen} className="flex min-h-8 w-full items-center gap-2 rounded-lg border-0 bg-transparent px-2 text-left text-[12px] text-ink-2 hover:bg-[var(--chip)]">
              맡을 사람 기다리는 일 {unassigned.length}
              <ChevronDown size={13} className="ml-auto" style={{ transform: queueOpen ? undefined : "rotate(-90deg)", transition: "transform 160ms" }} />
            </button>
            {queueOpen && unassigned.map(({ t, project, team }) => {
              const by = team.agents.find((a) => a.id === t.requestedBy);
              return (
                <button
                  key={`${project.id}-${t.id}`}
                  onClick={() => by && openIn(project.id, { name: "agent", id: by.id })}
                  title={by ? `${catName(by)}이(가) 나눈 일` : undefined}
                  className="flex min-h-8 w-full items-center gap-2 rounded-lg border-0 bg-transparent px-2 text-left text-[12.5px] hover:bg-[var(--chip)]"
                >
                  <span className="shrink-0 font-mono text-[11px] font-semibold">{t.id}</span>
                  <span className="min-w-0 flex-auto truncate">{t.title}</span>
                  {multi && <span className="max-w-[90px] shrink-0 truncate text-[11px] text-ink-2">{project.name}</span>}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {shown.length > 0 && (
        <div className="flex shrink-0 flex-col px-2 py-1" style={{ borderTop: "1px solid var(--line)" }}>
          {shown.map(({ project, team }) => (
            <TeamUsageBox key={project.id} projectId={project.id} team={team} label={multi ? project.name : undefined} />
          ))}
        </div>
      )}
      {shown.length > 0 && <div className="flex max-h-[38%] min-h-0 shrink-0 flex-col max-[820px]:max-h-[26%]" style={{ borderTop: "1px solid var(--line)" }}>
        <button onClick={() => setLogOpen((v) => !v)} aria-expanded={logOpen} className="flex items-center gap-1.5 border-0 bg-transparent px-4 pt-2.5 pb-1.5 text-left text-[13px] font-semibold">
          진행 기록
          <span className="text-[11.5px] font-normal text-ink-2">{events.length}</span>
          <ChevronDown size={13} className="ml-auto text-ink-2" style={{ transform: logOpen ? undefined : "rotate(-90deg)", transition: "transform 160ms" }} />
        </button>
        {logOpen && (
          <div role="tablist" aria-label="진행 기록 보기" className="flex shrink-0 gap-1 px-4 pb-1.5">
            {([["cards", `끝난 카드 ${finished.length}`], ["log", `기록 ${events.length}`]] as const).map(([id, label]) => (
              <button key={id} role="tab" aria-selected={logTab === id} onClick={() => setLogTab(id)} className="min-h-7 cursor-pointer rounded-full border-0 px-2.5 text-[11.5px]" style={logTab === id ? { background: "var(--chip)", color: "var(--text)", fontWeight: 600 } : { background: "transparent", color: "var(--text2)" }}>
                {label}
              </button>
            ))}
          </div>
        )}
        {logOpen && logTab === "cards" && (
          <ul aria-label="끝난 카드" className="m-0 flex min-h-0 list-none flex-col overflow-y-auto px-2 pb-2">
            {finished.map(({ t, project }) => (
              <li key={`${project.id}-${t.id}`} className="shrink-0">
                <button onClick={() => setOpened({ pid: project.id, id: t.id })} aria-haspopup="dialog" className="flex min-h-8 w-full cursor-pointer items-center gap-2 rounded-lg border-0 bg-transparent px-2 text-left text-[12.5px] hover:bg-[var(--chip)]">
                  <span className="shrink-0 font-mono text-[11px] font-semibold">{t.id}</span>
                  <span className="min-w-0 flex-auto truncate">{t.title}</span>
                  {multi && <span className="max-w-[90px] shrink-0 truncate text-[11px] text-ink-2">{project.name}</span>}
                  {t.stage === "failed" && <FailPill />}
                </button>
              </li>
            ))}
            {finished.length === 0 && <li className="px-2 text-[12px] text-ink-2">아직 끝난 카드가 없어요</li>}
          </ul>
        )}
        {logOpen && logTab === "log" && (
          <ol className="m-0 flex min-h-0 list-none flex-col gap-1.5 overflow-y-auto px-4 pt-0.5 pb-3">
            {events.map((e, i) => (
              <li key={`${e.project.id}-${e.at}-${i}`} className="flex gap-2 text-[12.5px] leading-[1.45]">
                <span className="w-9 shrink-0 pt-px font-mono text-[11px] text-ink-2">{clock(e.at)}</span>
                {/* a problem gets a red dot; the text stays plain */}
                <span className="mt-[7px] size-1.5 shrink-0 rounded-full" style={{ background: e.tone === "block" ? "var(--block)" : "transparent" }} />
                <span className="line-clamp-2 min-w-0">
                  {multi && <span className="text-ink-2">{e.project.name} · </span>}
                  {e.text}
                </span>
              </li>
            ))}
            {events.length === 0 && <li className="text-[12px] text-ink-2">아직 기록이 없어요</li>}
          </ol>
        )}
      </div>}
      {openedIn && openedTask && <ResultWindow key={`${opened!.pid}-${opened!.id}`} project={openedIn.project} team={openedIn.team} task={openedTask} onClose={() => setOpened(null)} />}
    </section>
  );
}
