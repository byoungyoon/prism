// 팀 탭 맨 위: 지금 일하는 팀원의 실제 터미널(CLI)을 칸으로 띄운다. 보는 용도라 읽기 전용(미리보기).
// 칸을 누르거나 '크게'를 누르면 작업자 화면으로 간다 (입력은 거기서만).
// 화면에 안 보이는 칸은 터미널을 그리지 않는다 (나가면 풀고, 다시 보이면 pty 출력 버퍼로 되살린다).
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { Agent, Project, Task, TeamSnapshot } from "../lib/api";
import { useApp } from "../store";
import { TerminalView } from "./LazyTerminal";
import { catName } from "./critters/pixel/coats";

/** 칸이 화면에 보이는지 (보이지 않으면 터미널을 그리지 않는다) */
function useInView<T extends Element>() {
  const ref = useRef<T>(null);
  const [inView, setInView] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined") {
      setInView(true);
      return;
    }
    const io = new IntersectionObserver(([e]) => setInView(!!e?.isIntersecting));
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return { ref, inView };
}

function Tile({ project, agent, task, big }: { project: Project; agent: Agent; task: Task | null; big: boolean }) {
  const openIn = useApp((s) => s.openIn);
  const { ref, inView } = useInView<HTMLDivElement>();
  const open = () => openIn(project.id, { name: "agent", id: agent.id });
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      open();
    }
  };
  const pct = task?.progress?.percent ?? null;
  // 구조화된 작업자(대화 화면)는 터미널이 없어서 지금 하는 일 한마디로 보인다
  const terminal = !agent.structured && agent.ptyId != null;
  return (
    <div
      ref={ref}
      role="button"
      tabIndex={0}
      aria-label={`${catName(agent)} 터미널 — 작업자 화면 열기`}
      onClick={open}
      onKeyDown={onKey}
      className="flex min-w-0 cursor-pointer flex-col overflow-hidden rounded-xl"
      style={{ background: "var(--term-bg)", color: "#e9e1d5", boxShadow: "0 10px 24px rgba(120,90,50,0.18)" }}
    >
      <div className="flex min-w-0 items-center gap-2 px-3 py-1.5 text-[12px]" style={{ borderBottom: "1px solid rgba(255,240,220,0.10)", color: "#c9bfb1" }}>
        <span className="shrink-0 font-semibold" style={{ color: "#f4ece0" }}>
          {catName(agent)}
        </span>
        <span className="min-w-0 flex-auto truncate">{task?.title ?? ""}</span>
        {pct != null && <span className="shrink-0 tabular-nums">{pct}%</span>}
        <span className="shrink-0 underline underline-offset-2">크게</span>
      </div>
      <div className="min-h-0 flex-auto p-2" style={{ height: big ? 400 : 260 }}>
        {terminal ? (
          inView ? (
            <TerminalView ptyId={agent.ptyId} preview fontSize={11} className="h-full w-full" />
          ) : null
        ) : (
          <p className="m-0 text-[12.5px] leading-snug" style={{ color: "#c9bfb1" }}>
            {task?.progress?.note ?? "하는 중이에요"}
          </p>
        )}
      </div>
    </div>
  );
}

export function WorkingTerminals({ project, team }: { project: Project; team: TeamSnapshot }) {
  const working = team.agents.filter((a) => a.role !== "lead" && a.status === "work");
  if (!working.length) return <p className="m-0 px-1 text-[12px] text-ink-2">지금 일하는 팀원이 없어요.</p>;
  const one = working.length === 1;
  return (
    <section aria-label="지금 일하는 팀원" className="flex min-w-0 flex-col gap-1.5">
      <div className={one ? "grid grid-cols-1 gap-3" : "grid grid-cols-1 gap-3 min-[600px]:grid-cols-2"}>
        {working.map((a) => (
          <Tile key={a.id} project={project} agent={a} task={team.tasks.find((t) => t.id === a.taskId) ?? null} big={one} />
        ))}
      </div>
    </section>
  );
}
