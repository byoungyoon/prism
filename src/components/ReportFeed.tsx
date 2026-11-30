// A team's work looked back on, as a date kanban (FeatureBoard): one card per feature, "지금" first,
// then the days work finished. Opening a card shows how the feature got there, step by step.
// Nothing is decided here: applying and redoing live on the 작업 보드, permission requests in the chat.
import { useOfficeTeams, useShownTeams } from "../store";
import type { Project, Task, TeamSnapshot } from "../lib/api";
import { FeatureBoard } from "./FeatureBoard";
import { byUrgency, features } from "../lib/featureBoard";

/** The card a task was split from: its requester's own card (a 팀장 handing work to 작업자). */
const parentOf = (task: Task, team: TeamSnapshot) => {
  const by = team.agents.find((a) => a.id === task.requestedBy);
  return by && by.role !== "lead" ? by.taskId : null;
};

function TeamSection({ project, team, multi }: { project: Project; team: TeamSnapshot; multi: boolean }) {
  if (!team.tasks.length) return null;
  const byId = new Map(team.tasks.map((t) => [t.id, t]));
  // the card a piece of work hangs under: follow-ups and sub-work climb to their first card
  const rootOf = (t: Task): Task => {
    for (let cur = t, i = 0; i < 20; i++) {
      const up = byId.get(cur.followOf ?? parentOf(cur, team) ?? "");
      if (!up) return cur;
      cur = up;
    }
    return t;
  };

  return (
    <section aria-label={`${project.name} 보고`} className="flex min-h-0 flex-auto flex-col gap-2">
      {multi && <h2 className="m-0 px-1 pt-1 text-[14px] font-semibold">{project.name}</h2>}
      <FeatureBoard pid={project.id} list={byUrgency(features(team.tasks, rootOf), team.agents)} agents={team.agents} />
    </section>
  );
}

/** `only`: one team's reports (the office's team tab); default every team on screen */
export function ReportFeed({ only }: { only?: string } = {}) {
  const all = useShownTeams();
  // one team from the office's tabs: it may be a team nobody is in, with cats left in the lounge
  const inOffice = useOfficeTeams();
  const shown = only ? inOffice.filter((x) => x.project.id === only) : all;
  if (!shown.length) return null;
  const multi = shown.length > 1;

  return (
    <section aria-label="보고 피드" className="flex min-h-0 min-w-0 flex-auto flex-col gap-4 overflow-y-auto px-1 pt-1 pb-4">
      {!shown.some(({ team }) => team.tasks.length) && (
        <div className="m-auto flex max-w-[300px] flex-col items-center gap-2 text-center">
          <span className="text-[15px] font-semibold">아직 한 일이 없어요</span>
          <span className="text-[13px] leading-relaxed text-ink-2">왼쪽에서 총괄에게 일을 시키면, 한 일이 여기에 날짜별로 정리돼요.</span>
        </div>
      )}
      {shown.map(({ project, team }) => (
        <TeamSection key={project.id} project={project} team={team} multi={multi} />
      ))}
    </section>
  );
}
