// One request's reports as one progress box: "T-1 ✓ · T-2 ✓ · T-3 진행 중" at a glance, and each
// card's report (with its 적용하기 buttons) opens on tap. Drawn where the newest report arrived.
import { useState } from "react";
import type { Project, Task } from "../lib/api";
import type { Bundle } from "../lib/chatFlow";
import { ChevronDown } from "./icons";
import { Markdown } from "./Markdown";
import { FailPill } from "./ReportFold";
import { MergeActions, MergeAllButton, brief, hasDecision, redoOf } from "./MergeActions";

type State = { label: string; tone: "done" | "wait" | "run" | "fail" };

function stateOf(t: Task, all: Task[]): State {
  if (redoOf(all, t.id)) return { label: "다시 하는 중", tone: "run" };
  switch (t.stage) {
    case "done":
      return { label: "✓ 완료", tone: "done" };
    case "review":
      return { label: "✓ 적용 대기", tone: "wait" };
    case "failed":
      return { label: "실패", tone: "fail" };
    case "running":
      return { label: "진행 중", tone: "run" };
    default:
      return { label: "대기", tone: "run" };
  }
}

const toneColor = { done: "var(--work-ink)", wait: "var(--work-ink)", run: "var(--text2)", fail: "var(--block-ink)" } as const;

function Row({ task, state, report, project }: { task: Task; state: State; report?: string; project?: Project }) {
  const [open, setOpen] = useState(false);
  const canOpen = !!report;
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
        <span className="min-w-0 flex-auto truncate">{task.title}</span>
        {state.tone === "fail" ? (
          <FailPill />
        ) : (
          <span className="flex shrink-0 items-center gap-1 text-[11.5px] font-semibold" style={{ color: toneColor[state.tone] }}>
            {state.tone === "run" && <span className="s-work size-[6px] rounded-full" style={{ background: "var(--amber)" }} />}
            {state.label}
          </span>
        )}
        {canOpen && <ChevronDown size={13} className="shrink-0 text-ink-2" style={{ transform: open ? "rotate(180deg)" : undefined, transition: "transform 160ms" }} />}
      </button>
      {open && report && (
        <div className="px-3 pb-2.5 text-[13px] leading-relaxed select-text">
          <Markdown text={report} />
        </div>
      )}
      {project && report && hasDecision(task) && (
        <div className="px-3 pb-2.5">
          <MergeActions project={project} task={task} what={open ? null : brief(report)} />
        </div>
      )}
    </div>
  );
}

/** A request's cards and their reports, as one box. */
export function ProgressBundle({ bundle, tasks, project }: { bundle: Bundle; tasks: Task[]; project?: Project }) {
  const cards = bundle.cards.map((id) => tasks.find((t) => t.id === id)).filter((t): t is Task => !!t);
  if (!cards.length) return null;
  const states = cards.map((t) => stateOf(t, tasks));
  const finished = states.filter((s) => s.tone === "done" || s.tone === "wait").length;
  const failed = states.some((s) => s.tone === "fail");
  const all = finished === cards.length;
  const waiting = cards.filter((_, i) => states[i].tone === "wait");
  return (
    <div
      className="flex w-full min-w-0 flex-col rounded-xl"
      style={{
        background: failed ? "var(--block-bg)" : "rgba(127,176,138,0.12)",
        border: `1.5px solid ${failed ? "var(--block)" : "rgba(127,176,138,0.55)"}`,
        boxShadow: "var(--shadow-sm)",
      }}
    >
      <div className="flex min-w-0 items-center gap-2 px-3 py-2">
        <span className="text-[12.5px] font-semibold">{all ? "모두 끝났어요" : "진행 상황"}</span>
        <span className="text-[11.5px] text-ink-2">
          {finished}/{cards.length}
        </span>
        <span className="ml-auto h-1.5 w-16 shrink-0 overflow-hidden rounded-full" style={{ background: "var(--chip)" }} aria-hidden>
          <span className="block h-full rounded-full" style={{ width: `${(finished / cards.length) * 100}%`, background: "var(--work-ink)", transition: "width 300ms" }} />
        </span>
      </div>
      {project && waiting.length >= 2 && <MergeAllButton project={project} tasks={waiting} />}
      {cards.map((t, i) => (
        <Row key={t.id} task={t} state={states[i]} report={bundle.reports[t.id]?.text} project={project} />
      ))}
    </div>
  );
}
