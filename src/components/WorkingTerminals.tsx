// 팀 탭: 지금 일하는 팀원 한 명마다 '실시간 화면'(작업자 화면과 같은 컴포넌트)을 격자로 화면 전체에 깐다.
// 칸 머리는 얇은 한 줄(고양이 이름 · 카드 제목)이고 머리를 누르면 작업자 화면으로 간다. 칸 맨 아래에서 바로 지시할 수 있다.
import type { Agent, Project, Task, TeamSnapshot } from "../lib/api";
import { useApp } from "../store";
import { columnsFor } from "../lib/workingGrid";
import { isWorkingNow, waitingWord } from "../lib/crew";
import { LiveScreen } from "./LiveScreen";
import { catName } from "./critters/pixel/coats";

function Tile({ project, team, agent, task }: { project: Project; team: TeamSnapshot; agent: Agent; task: Task | null }) {
  const openIn = useApp((s) => s.openIn);
  // 허락·질문 답을 기다리는 중이면 작은 표시를 단다 (칸은 그대로 남는다)
  const waiting = waitingWord(agent, team);
  return (
    <div className="flex min-h-0 min-w-0 flex-col gap-1.5">
      <button
        type="button"
        aria-label={`${catName(agent)} 작업자 화면 열기`}
        onClick={() => openIn(project.id, { name: "agent", id: agent.id })}
        className="flex min-w-0 shrink-0 cursor-pointer items-center gap-2 border-0 bg-transparent px-1 py-0.5 text-left text-[12.5px]"
        style={{ color: "var(--text2)" }}
      >
        <span className="shrink-0 font-semibold" style={{ color: "var(--text)" }}>
          {catName(agent)}
        </span>
        <span className="min-w-0 flex-auto truncate">{task?.title ?? ""}</span>
        {waiting && (
          <span className="shrink-0 rounded px-1.5 py-px text-[11px] font-semibold" style={{ background: "var(--block-bg)", color: "var(--block-ink)" }}>
            {waiting}
          </span>
        )}
      </button>
      <LiveScreen
        projectId={team.projectId}
        agent={agent}
        parent={team.agents.find((a) => a.id === agent.parentId)}
        compact
        className="min-h-0 flex-auto"
      />
    </div>
  );
}

export function WorkingTerminals({ project, team }: { project: Project; team: TeamSnapshot }) {
  const working = team.agents.filter((a) => a.role !== "lead" && isWorkingNow(a));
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
        <Tile key={a.id} project={project} team={team} agent={a} task={team.tasks.find((t) => t.id === a.taskId) ?? null} />
      ))}
    </section>
  );
}
