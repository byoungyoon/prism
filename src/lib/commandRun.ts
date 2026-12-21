// Runs a '/' command typed in a 총괄 chat (T-293): finds the command, gives it the app's actions, and
// leaves its one-line result in the chat as a notice. Nothing here is sent to the 총괄.
import { api, type Agent, type TeamSnapshot } from "./api";
import { useApp } from "../store";
import { parseCommand, statusLine, type CommandCtx, type Outcome, type RoleKey } from "./chatCommands";

export interface CommandEnv {
  /** the teams the person named (@팀이름) or the chat's one team */
  targets: string[];
  /** every team on this screen */
  shown: string[];
}

const LEAD_ROLE: Record<RoleKey, string> = { lead: "총괄", managers: "팀장", workers: "작업자" };
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const st = () => useApp.getState();
const nameOf = (pid: string) => st().projects.find((p) => p.id === pid)?.name ?? "팀";
const teamOf = (pid: string): TeamSnapshot | undefined => st().teams[pid];

function ctxFor(env: CommandEnv): CommandCtx {
  return {
    targets: env.targets,
    shown: env.shown,
    name: nameOf,
    async setModel(pid, role, model) {
      const project = st().projects.find((p) => p.id === pid);
      if (!project) throw new Error("팀을 찾지 못했어요");
      const cur = project.team[role];
      if (cur.agent !== "claude") return `${nameOf(pid)}: ${LEAD_ROLE[role]}은(는) ${cur.agent} AI를 써요. haiku·sonnet·opus는 Claude 모델이라 바꿀 수 없어요.`;
      // the same save as 팀 설정 (a changed model makes the team's preset "custom")
      const saved = await api.setTeam(pid, { ...project.team, preset: "custom", [role]: { ...cur, model } });
      useApp.setState((s) => ({ projects: s.projects.map((p) => (p.id === pid ? saved : p)) }));
      return `${nameOf(pid)} ${LEAD_ROLE[role]} 모델을 ${model}로 바꿨어요. 다음에 출근하는 팀원부터 적용돼요.`;
    },
    async makeCard(pid, to, text) {
      const project = st().projects.find((p) => p.id === pid);
      if (to === "manager" && !(project && project.team.managers.max > 0)) {
        return `${nameOf(pid)}: 팀장 자리가 없어요. 팀 설정에서 팀장 인원을 1명 이상으로 해 주세요.`;
      }
      const title = text.split("\n")[0].slice(0, 40);
      const line = await api.delegateCard(pid, to, title, text);
      const id = /T-\d+/.exec(line)?.[0] ?? "";
      return `${nameOf(pid)}: ${to === "manager" ? "팀장" : "작업자"}에게 카드 ${id || ""}를 만들었어요 — ${title}`;
    },
    async newChat(pid) {
      const lead = teamOf(pid)?.agents.find((a: Agent) => a.role === "lead");
      if (!lead || lead.status === "off") return `${nameOf(pid)}: 팀이 출근한 뒤에 새로 시작할 수 있어요.`;
      if (lead.status === "work" || lead.status === "block") {
        useApp.setState((s) => ({ renewPending: { ...s.renewPending, [pid]: true } }));
        return `${nameOf(pid)}: 총괄이 일하는 중이라, 답이 끝나면 새 대화로 시작할게요.`;
      }
      await api.renewLead(pid);
      return `${nameOf(pid)}: 총괄 대화를 새로 시작했어요. 인수인계 메모를 남기고 넘어갔어요. 카드와 팀원은 그대로예요.`;
    },
    async pauseCard(pid, taskId) {
      const task = teamOf(pid)?.tasks.find((t) => t.id === taskId);
      if (!task) return `${nameOf(pid)}: ${taskId} 카드가 없어요.`;
      if (!task.assignee || task.stage !== "running") return `${nameOf(pid)}: ${taskId}는 지금 일하고 있지 않아요.`;
      await api.pauseAgent(pid, task.assignee);
      return `${nameOf(pid)}: ${taskId} 작업자를 잠시 멈췄어요. 나중에 이어서 할 수 있어요.`;
    },
    async pauseAll(pid) {
      const working = (teamOf(pid)?.agents ?? []).filter((a) => a.role !== "lead" && a.status === "work");
      if (!working.length) return `${nameOf(pid)}: 지금 일하는 팀원이 없어요.`;
      for (const a of working) await api.pauseAgent(pid, a.id);
      return `${nameOf(pid)}: 일하던 팀원 ${working.length}명을 잠시 멈췄어요. 나중에 이어서 할 수 있어요.`;
    },
    status(pid) {
      const team = teamOf(pid);
      return team ? statusLine(nameOf(pid), team) : `${nameOf(pid)}: 출근 전이에요.`;
    },
  };
}

/**
 * Runs the text if it is a command (returns null when it is not). The result is recorded as a chat notice;
 * `keep` is the text to put back in the box when the command needs more input.
 */
export async function runChatCommand(raw: string, env: CommandEnv, original = raw): Promise<Outcome | null> {
  const parsed = parseCommand(raw);
  if (!parsed) return null;
  const note = (pid: string | null, o: Outcome) => st().noteCommand(pid, o.text);
  if (!parsed.ok) {
    const out: Outcome = {
      text: `‘/${parsed.word}’는 모르는 명령이에요.${parsed.near.length ? ` 혹시 ${parsed.near.join(", ")}을(를) 찾으셨나요?` : " /도움 을 치면 명령 목록을 볼 수 있어요."}`,
    };
    note(null, out);
    return out;
  }
  const { cmd } = parsed;
  // a team command needs a team: the named ones, or the only one on screen
  const targets = cmd.scope === "team" ? (env.targets.length ? env.targets : env.shown.length === 1 ? env.shown : []) : env.targets;
  if (cmd.scope === "team" && !targets.length) {
    const out: Outcome = { text: "어느 팀에 할지 골라 주세요. 글 안에 @팀이름을 넣어 주세요.", keep: original };
    note(null, out);
    return out;
  }
  let out: Outcome;
  try {
    out = await cmd.run(parsed.args, parsed.rest, ctxFor({ targets, shown: env.shown }));
  } catch (e) {
    out = { text: `‘/${cmd.name}’을(를) 하지 못했어요: ${msg(e)}` };
  }
  note(targets.length === 1 ? targets[0] : null, out);
  return out;
}
