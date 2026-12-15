// One request's work as one card in the chat, changing in place: 맡김 → 작업 중 → 확인 중 → ✓ 적용됨.
// Each card is one line; tap it for the full report. Buttons show up only on a line the user has to
// decide (check failed, a clash, or 자동 적용 off). The 총괄's replies to the reports are folded in —
// only its newest closing line sits under the card. Once everything is applied, the card folds to one line.
import { useState } from "react";
import { useApp } from "../store";
import { api, type MergeOutcome, type Project, type Task } from "../lib/api";
import type { WorkGroup } from "../lib/chatFlow";
import { headline, phaseOf, plainLines, weightOf, type Phase } from "../lib/workPhase";
import { ChevronDown } from "./icons";
import { Markdown } from "./Markdown";
import { FailPill, firstLine } from "./ReportFold";
import { CheckBadge, MergeActions, MergeAllButton, NoteLine, RedoBox, redoOf, useMergeCheck } from "./MergeActions";
import { Shots } from "./Shots";

const primary = { background: "var(--amber)", color: "#2B2520" } as const;
const quiet = { background: "var(--chip)", color: "var(--text)" } as const;
const button = "min-h-8 shrink-0 rounded-full border-0 px-3.5 text-[12.5px] font-semibold disabled:opacity-50";

/** The user's say on one card: apply it anyway (or close it when nothing changed), or hand it back. */
function Decide({ project, task, action, redoOnly }: { project: Project; task: Task; action?: string; redoOnly?: boolean }) {
  const setError = useApp((s) => s.setError);
  const check = useMergeCheck(project.id, task);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<MergeOutcome | null>(null);
  const [asking, setAsking] = useState(false);
  const empty = check?.commits === 0;
  const apply = async () => {
    if (busy) return;
    setBusy(true);
    setNote(null);
    try {
      if (empty) await api.taskComplete(project.id, task.id);
      else setNote((await api.taskMerge(project.id, [task.id]))[0] ?? null);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex min-w-0 flex-col gap-1.5 px-3 pb-2.5">
      <div className="flex flex-wrap items-center justify-end gap-2">
        {!redoOnly && !check && <span className="mr-auto text-[12px] text-ink-2">바뀐 내용 확인 중…</span>}
        {!redoOnly && empty && <span className="mr-auto text-[12px] text-ink-2">바뀐 파일이 없어요</span>}
        <button onClick={() => setAsking((v) => !v)} aria-expanded={asking} disabled={busy} className={button} style={quiet}>
          다시 맡기기
        </button>
        {!redoOnly && (
          <button onClick={() => void apply()} disabled={busy || !check} className={button} style={primary}>
            {busy ? "적용하는 중…" : empty ? "완료" : action}
          </button>
        )}
      </div>
      {asking && <RedoBox project={project} task={task} onClose={() => setAsking(false)} />}
      {note && note.result !== "merged" && <NoteLine note={note} />}
    </div>
  );
}

function Status({ phase }: { phase: Phase }) {
  if (phase.kind === "fail") return <FailPill />;
  const color = phase.kind === "applied" ? "var(--work-ink)" : phase.kind === "ask" ? "var(--block-ink)" : "var(--text2)";
  const moving = phase.kind === "work" || phase.kind === "check" || phase.kind === "redo";
  return (
    <span className="flex shrink-0 items-center gap-1 text-[11.5px] font-semibold" style={{ color }}>
      {moving && <span className="s-work size-[6px] rounded-full" style={{ background: "var(--amber)" }} />}
      {phase.label}
      {phase.kind === "work" && phase.percent !== null && <span className="font-normal">{phase.percent}%</span>}
    </span>
  );
}

/** `startOpen`: the card was opened with '자세히', so each row starts with its full report showing. */
function Row({ task, phase, report, project, startOpen }: { task: Task; phase: Phase; report?: string; project?: Project; startOpen?: boolean }) {
  const [open, setOpen] = useState(!!startOpen);
  const [shots, setShots] = useState(false);
  // the full report: the worker's own words, then what the 총괄 said about it
  const detail = [task.summary?.trim(), report?.trim()].filter(Boolean).join("\n\n---\n\n");
  const canOpen = !!detail || (task.shots?.length ?? 0) > 0;
  const line = firstLine(task.summary ?? "");
  return (
    <div className="flex min-w-0 flex-col" style={{ borderTop: "1px solid var(--line)" }}>
      <button
        type="button"
        aria-expanded={canOpen ? open : undefined}
        disabled={!canOpen}
        onClick={() => setOpen((v) => !v)}
        className="flex min-h-9 w-full min-w-0 items-center gap-2 border-0 bg-transparent px-3 py-1.5 text-left text-[12.5px] disabled:cursor-default"
      >
        <span className="shrink-0 font-mono text-[11.5px] font-semibold">{task.id}</span>
        <span className="min-w-0 flex-auto truncate" title={line || task.title}>
          {task.title}
          {!open && line && <span className="text-ink-2"> · {line}</span>}
        </span>
        <Status phase={phase} />
        {canOpen && <ChevronDown size={13} className="shrink-0 text-ink-2" style={{ transform: open ? "rotate(180deg)" : undefined, transition: "transform 160ms" }} />}
      </button>
      {open && (
        <div className="flex min-w-0 flex-col gap-2 px-3 pb-2.5">
          {(task.check || (task.shots?.length ?? 0) > 0) && (
            <div className="flex flex-wrap items-center gap-2">
              {task.check && <CheckBadge check={task.check} />}
              {(task.shots?.length ?? 0) > 0 && (
                <button onClick={() => setShots((v) => !v)} aria-expanded={shots} className="shrink-0 rounded-full border-0 px-2 py-px text-[11.5px] font-semibold" style={quiet}>
                  🖼 바뀐 화면 {task.shots!.length}장 {shots ? "접기" : "보기"}
                </button>
              )}
            </div>
          )}
          {shots && project && <Shots pid={project.id} task={task} />}
          {detail && (
            <div className="text-[13px] leading-relaxed select-text">
              <Markdown text={detail} />
            </div>
          )}
          {project && (phase.kind === "applied" || phase.kind === "undone") && <MergeActions project={project} task={task} />}
        </div>
      )}
      {project && phase.kind === "ask" && <Decide project={project} task={task} action={phase.action} />}
      {project && phase.kind === "fail" && <Decide project={project} task={task} redoOnly />}
    </div>
  );
}

/**
 * What the applied cards changed, in plain words, under the folded line. One card: up to 3 lines;
 * several: one line per card. The full report sits behind '자세히'.
 */
function FoldedSummary({ cards, onMore }: { cards: Task[]; onMore: () => void }) {
  const single = cards.length === 1;
  const items = cards.map((t) => ({ id: t.id, lines: plainLines(t.summary, single ? 3 : 1) })).filter((x) => x.lines.length);
  return (
    <div className="flex min-w-0 flex-col gap-0.5 px-3 pb-2" style={{ borderTop: "1px solid var(--line)" }}>
      <div className="flex min-w-0 flex-col gap-0.5 pt-2 text-[12.5px] leading-snug text-ink-2 select-text">
        {items.map((x) =>
          single ? (
            x.lines.map((l, i) => <p key={i} className="m-0 min-w-0">{l}</p>)
          ) : (
            <p key={x.id} className="m-0 min-w-0 truncate">
              <span className="font-mono text-[11.5px] font-semibold">{x.id}</span> {x.lines[0]}
            </p>
          ),
        )}
      </div>
      <button type="button" onClick={onMore} className="self-start border-0 bg-transparent p-0 text-[12px] font-semibold text-ink-2 underline-offset-2 hover:underline">
        자세히
      </button>
    </div>
  );
}

/** One request's work card. `leadBusy`: the 총괄 is thinking right now, so a reply may still come. */
export function WorkCard({ group, tasks, project, leadBusy }: { group: WorkGroup; tasks: Task[]; project?: Project; leadBusy: boolean }) {
  const cards = group.cards.map((id) => tasks.find((t) => t.id === id)).filter((t): t is Task => !!t);
  const auto = project?.team.autoMerge ?? false;
  const phases = cards.map((t) => phaseOf(t, { auto, answered: !!group.reports[t.id], leadBusy, redo: redoOf(tasks, t.id) }));
  const head = headline(phases);
  const [open, setOpen] = useState(false);
  if (!cards.length) return null;
  const done = phases.reduce((n, p) => n + weightOf(p), 0) / cards.length;
  const closing = group.last ? firstLine(group.last.text) : "";
  // the 총괄 can't apply these itself: with 2+ waiting, one button for all
  const waiting = cards.filter((t, i) => phases[i].kind === "ask" && t.check !== "failed");
  const tint = head.tone === "fail" || head.tone === "ask";
  const showRows = !head.folded || open;
  return (
    <div className="flex w-full min-w-0 flex-col gap-1.5 [overflow-wrap:anywhere]">
      <div
        className="flex w-full min-w-0 flex-col rounded-xl"
        style={{
          background: tint ? "var(--block-bg)" : "rgba(127,176,138,0.12)",
          border: `1.5px solid ${tint ? "var(--block)" : "rgba(127,176,138,0.55)"}`,
          boxShadow: "var(--shadow-sm)",
        }}
      >
        <button
          type="button"
          aria-expanded={head.folded ? open : undefined}
          disabled={!head.folded}
          onClick={() => setOpen((v) => !v)}
          className="flex min-h-9 w-full min-w-0 items-center gap-2 border-0 bg-transparent px-3 py-2 text-left disabled:cursor-default"
        >
          <span className="min-w-0 text-[12.5px] font-semibold" style={{ color: head.folded ? "var(--work-ink)" : undefined }}>
            {head.folded ? `✓ ${head.text}` : head.text}
          </span>
          {head.folded ? (
            <ChevronDown size={13} className="ml-auto shrink-0 text-ink-2" style={{ transform: open ? "rotate(180deg)" : undefined, transition: "transform 160ms" }} />
          ) : (
            <span className="ml-auto h-1.5 w-16 shrink-0 overflow-hidden rounded-full" style={{ background: "var(--chip)" }} aria-hidden>
              <span className="block h-full rounded-full" style={{ width: `${Math.round(done * 100)}%`, background: "var(--work-ink)", transition: "width 300ms" }} />
            </span>
          )}
        </button>
        {head.folded && !open && <FoldedSummary cards={cards} onMore={() => setOpen(true)} />}
        {showRows && project && waiting.length >= 2 && <MergeAllButton project={project} tasks={waiting} />}
        {showRows && cards.map((t, i) => <Row key={t.id} task={t} phase={phases[i]} report={group.reports[t.id]?.text} project={project} startOpen={head.folded} />)}
      </div>
      {closing && <p className="m-0 px-1 text-[12.5px] leading-snug text-ink-2 select-text">{closing}</p>}
    </div>
  );
}
