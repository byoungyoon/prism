// 책상 앞 이름표: 누가(이름·역할) · 무슨 일을 하는지 쉬운 한 줄 · 얼마나 남았는지(얇은 막대).
// 사무실을 한눈에 훑어도 "누가 무엇을, 얼마나"가 보이게 (T-237).
import { useEffect, useState } from "react";
import type { Agent, Task, TeamSnapshot } from "../../lib/api";
import { eta } from "../../lib/featureBoard";
import { waitingWord } from "../../lib/crew";
import { catName } from "../critters/pixel/coats";

const ROLE_WORD = { lead: "총괄", mgr: "팀장", worker: "작업자" } as const;

/** 이름표의 분위기: 일하는 중 · 나를 기다림 · 멈춤 · 그 밖(조용) */
export type TagMood = "work" | "ask" | "stop" | "calm";

/** 남은 시간 글자가 흘러가도록 가끔 다시 그린다 */
function useTick(ms = 30_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

/** 지금 하는 일, 쉬운 한 줄 */
export function deskLine(a: Agent, team: TeamSnapshot, task: Task | undefined, asking: boolean, stopped: boolean): string {
  if (stopped) return "멈췄어요 · 눌러서 살펴봐 주세요";
  if (asking) return "허락을 기다려요";
  if (a.role === "lead") {
    if (a.status === "block") return "질문이 있어요";
    return a.status === "work" ? "지시를 나누는 중" : "지시를 기다려요";
  }
  if (a.status === "block") return "질문이 있어요";
  const wait = waitingWord(a, team);
  const note = task?.stage === "running" ? task.progress?.note : null;
  if (note) return note;
  if (task) return task.title;
  return wait ?? "작업 중";
}

export function DeskTag({ agent, team, task, mood, line }: { agent: Agent; team: TeamSnapshot; task?: Task; mood: TagMood; line: string }) {
  const now = useTick();
  const e = task ? eta(task, team.tasks, now) : null;
  const left = e ? [e.label, e.left].filter(Boolean).join(" · ") : "";
  return (
    <span className={`of-tag of-tag-${mood}`}>
      <span className="of-tag-head">
        <span className="of-tag-dot" aria-hidden="true" />
        <b className="of-tag-name">{catName(agent)}</b>
        {catName(agent) !== ROLE_WORD[agent.role] && <span className="of-tag-role">{ROLE_WORD[agent.role]}</span>}
        {task && <span className="of-tag-id">{task.id}</span>}
      </span>
      <span className="of-tag-line" title={line}>
        {line}
      </span>
      {e && (
        <span className="of-tag-eta" title={e.note ?? undefined}>
          <span className="of-tag-bar" role="progressbar" aria-label={`${task!.id} 진행`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={e.percent ?? undefined}>
            {e.percent != null && <span style={{ width: `${Math.max(4, e.percent)}%`, opacity: e.guess ? 0.6 : 1 }} />}
          </span>
          {left && <span className="of-tag-left">{left}</span>}
        </span>
      )}
    </span>
  );
}
