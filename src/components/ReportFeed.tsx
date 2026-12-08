// A team's work looked back on as '내가 시킨 일' (RequestHistory): one line per request I made in the
// chat, newest first, with its status and the final report's summary; who did what opens on a click.
// Nothing is decided here: applying and redoing live on the 작업 보드, permission requests in the chat.
import { useOfficeTeams, useShownTeams } from "../store";
import type { Project, TeamSnapshot } from "../lib/api";
import { RequestHistory } from "./RequestHistory";

function TeamSection({ project, team, multi }: { project: Project; team: TeamSnapshot; multi: boolean }) {
  if (!team.tasks.length && !team.chat.some((m) => m.kind === "me")) return null;
  return (
    <section aria-label={`${project.name} 보고`} className="flex min-w-0 flex-col gap-2">
      {multi && <h2 className="m-0 px-1 pt-1 text-[14px] font-semibold">{project.name}</h2>}
      <RequestHistory pid={project.id} chat={team.chat} tasks={team.tasks} agents={team.agents} />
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
      {!shown.some(({ team }) => team.tasks.length || team.chat.some((m) => m.kind === "me")) && (
        <div className="m-auto flex max-w-[300px] flex-col items-center gap-2 text-center">
          <span className="text-[15px] font-semibold">아직 시킨 일이 없어요</span>
          <span className="text-[13px] leading-relaxed text-ink-2">왼쪽에서 총괄에게 일을 시키면, 시킨 일과 결과가 여기에 차례대로 쌓여요.</span>
        </div>
      )}
      <div className="mx-auto flex w-full max-w-[720px] flex-col gap-4">
        {shown.map(({ project, team }) => (
          <TeamSection key={project.id} project={project} team={team} multi={multi} />
        ))}
      </div>
    </section>
  );
}
