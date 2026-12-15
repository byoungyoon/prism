// 팀 탭: 지금 일하는 팀원의 실제 터미널(작업자 화면과 같은 pty)을 격자로 화면 전체에 깐다.
// 칸 머리는 얇은 한 줄(고양이 이름 · 카드 제목)이고 머리를 누르면 작업자 화면으로 간다. 칸 안에서 직접 입력·스크롤한다.
import type { Agent, Project, Task, TeamSnapshot } from "../lib/api";
import { useApp } from "../store";
import { columnsFor } from "../lib/workingGrid";
import { TerminalView } from "./LazyTerminal";
import { catName } from "./critters/pixel/coats";

function Tile({ project, agent, task }: { project: Project; agent: Agent; task: Task | null }) {
  const openIn = useApp((s) => s.openIn);
  // 구조화된 작업자(대화 화면)는 터미널이 없어서 지금 하는 일 한마디로 보인다
  const terminal = !agent.structured && agent.ptyId != null;
  return (
    <div className="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-xl" style={{ background: "var(--term-bg)", color: "#e9e1d5", boxShadow: "0 10px 24px rgba(120,90,50,0.18)" }}>
      <button
        type="button"
        aria-label={`${catName(agent)} 작업자 화면 열기`}
        onClick={() => openIn(project.id, { name: "agent", id: agent.id })}
        className="flex min-w-0 shrink-0 cursor-pointer items-center gap-2 border-0 bg-transparent px-3 py-1 text-left text-[12px]"
        style={{ borderBottom: "1px solid rgba(255,240,220,0.10)", color: "#c9bfb1" }}
      >
        <span className="shrink-0 font-semibold" style={{ color: "#f4ece0" }}>
          {catName(agent)}
        </span>
        <span className="min-w-0 flex-auto truncate">{task?.title ?? ""}</span>
      </button>
      <div className="min-h-0 flex-auto p-1.5">
        {terminal ? (
          <TerminalView ptyId={agent.ptyId} tile fontSize={12} className="h-full w-full" />
        ) : (
          <p className="m-0 px-1.5 py-1 text-[12.5px] leading-snug" style={{ color: "#c9bfb1" }}>
            {task?.progress?.note ?? "하는 중이에요"}
          </p>
        )}
      </div>
    </div>
  );
}

export function WorkingTerminals({ project, team }: { project: Project; team: TeamSnapshot }) {
  const working = team.agents.filter((a) => a.role !== "lead" && a.status === "work");
  if (!working.length)
    return (
      <div className="flex min-h-0 flex-auto items-center justify-center">
        <p className="m-0 text-[13px] text-ink-2">지금 일하는 팀원이 없어요</p>
      </div>
    );
  const one = working.length === 1;
  return (
    <section
      aria-label="지금 일하는 팀원"
      className="grid min-h-0 min-w-0 flex-auto gap-2 overflow-y-auto"
      style={{
        gridTemplateColumns: `repeat(${columnsFor(working.length)}, minmax(0, 1fr))`,
        // 한 명이면 한 칸이 화면을 다 채우고, 여럿이면 줄마다 적어도 240px 높이로 두고 넘치면 스크롤한다
        gridAutoRows: one ? "minmax(0, 1fr)" : "minmax(240px, 1fr)",
      }}
    >
      {working.map((a) => (
        <Tile key={a.id} project={project} agent={a} task={team.tasks.find((t) => t.id === a.taskId) ?? null} />
      ))}
    </section>
  );
}
