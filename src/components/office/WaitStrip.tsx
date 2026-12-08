// 사무실 맨 위 띠: 지금 몇 명이 일하고 쉬는지, 그리고 "나를 기다리는 것"(허락·질문·결과 확인)을
// 한 줄로. 하나를 누르면 그 팀원의 작업 화면(그 일의 대화)으로 바로 간다 (T-237).
import { useApp, waitsForMe } from "../../store";
import type { Project, TeamSnapshot } from "../../lib/api";
import { plainAction } from "../../lib/plainAction";
import { catName } from "../critters/pixel/coats";

type Wait = { key: string; kind: "ask" | "question" | "check"; project: Project; agentId: string | null; who: string; what: string };

/** 나를 기다리는 것들: 허락 요청, 답을 기다리는 질문, 확인을 기다리는 결과 */
export function waitsOf(shown: { project: Project; team: TeamSnapshot }[]): Wait[] {
  const out: Wait[] = [];
  for (const { project, team } of shown) {
    const name = (id: string | null) => {
      const a = id ? team.agents.find((x) => x.id === id) : undefined;
      return a ? catName(a) : "팀원";
    };
    for (const m of team.chat) {
      if (!waitsForMe(m)) continue;
      if (m.permission) out.push({ key: `${project.id}:p${m.id}`, kind: "ask", project, agentId: m.permission.agentId, who: name(m.permission.agentId), what: plainAction(m.permission.tool, m.permission.detail) });
      else if (m.escalation) out.push({ key: `${project.id}:q${m.id}`, kind: "question", project, agentId: m.escalation.agentId, who: name(m.escalation.agentId), what: "질문에 답해 주세요" });
    }
    for (const t of team.tasks)
      if (t.stage === "review") {
        const a = t.assignee ? team.agents.find((x) => x.id === t.assignee) : undefined;
        out.push({ key: `${project.id}:t${t.id}`, kind: "check", project, agentId: a?.id ?? null, who: a ? catName(a) : (t.who ?? project.name), what: `${t.id} 확인해 주세요` });
      }
  }
  // 허락이 가장 급하다: 팀원이 멈춰 서서 기다린다
  const rank = { ask: 0, question: 1, check: 2 } as const;
  return out.sort((a, b) => rank[a.kind] - rank[b.kind]);
}

const ICON = { ask: "🙋", question: "💬", check: "📋" } as const;
const MAX = 4;

export function WaitStrip({ shown, working, resting }: { shown: { project: Project; team: TeamSnapshot }[]; working: number; resting: number }) {
  const openIn = useApp((s) => s.openIn);
  const waits = waitsOf(shown);
  const go = (w: Wait) => openIn(w.project.id, w.agentId ? { name: "agent", id: w.agentId } : { name: "main" });
  const many = shown.length > 1;
  return (
    <div className="of-strip" role="region" aria-label="사무실 요약">
      <span className="of-strip-count">
        <span className="of-strip-pill of-strip-work">일하는 중 {working}</span>
        <span className="of-strip-pill">쉬는 중 {resting}</span>
      </span>
      {waits.length ? (
        <span className="of-strip-waits">
          <span className="of-strip-label">나를 기다려요 {waits.length}</span>
          {waits.slice(0, MAX).map((w) => (
            <button key={w.key} className={`of-wait of-wait-${w.kind}`} onClick={() => go(w)} title={`${w.project.name} · ${w.who} · ${w.what}`}>
              <span aria-hidden="true">{ICON[w.kind]}</span>
              <b>{w.who}</b>
              <span className="of-wait-what">
                {w.what}
                {many ? ` · ${w.project.name}` : ""}
              </span>
            </button>
          ))}
          {waits.length > MAX && <span className="of-strip-more">외 {waits.length - MAX}건</span>}
        </span>
      ) : (
        <span className="of-strip-calm">기다리는 일 없음 · 다들 알아서 하는 중이에요</span>
      )}
    </div>
  );
}
