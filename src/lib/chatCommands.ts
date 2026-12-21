// 총괄 채팅의 '/' 명령 (T-293). 명령 표 한 곳에 이름·별칭·인자·설명·실행을 모은다.
// 여기는 순수 함수만 둔다 (테스트가 React·Tauri 없이 돈다). 실제 실행에 필요한 것은 ctx로 받는다.

export type RoleKey = "lead" | "managers" | "workers";

/** 역할 이름 → 팀 설정의 역할 (한글과 영어 별칭) */
export const ROLE_WORDS: Record<string, RoleKey> = {
  총괄: "lead",
  lead: "lead",
  팀장: "managers",
  manager: "managers",
  작업자: "workers",
  worker: "workers",
};
const ROLE_LABEL: Record<RoleKey, string> = { lead: "총괄", managers: "팀장", workers: "작업자" };
export const MODEL_WORDS = ["haiku", "sonnet", "opus"];
const LEAD_WORDS: Record<string, string> = { work: "생각하는 중", wait: "지시를 기다리는 중", block: "막혀서 멈춤", off: "퇴근", done: "쉬는 중" };

/** a command's result line in the chat (kept in the app, not sent to the 총괄) */
export interface CommandNote {
  id: number;
  pid: string | null;
  text: string;
  at: number;
}

/** what a command reports: one notice line, and (when it needs more input) the text to put back in the box */
export interface Outcome {
  text: string;
  keep?: string;
}

/** what a command can do: the teams it applies to and the actions the app provides (see commandRun.ts) */
export interface CommandCtx {
  /** the teams the command is for (project ids); a team command always has at least one */
  targets: string[];
  /** every team on this screen */
  shown: string[];
  name(pid: string): string;
  setModel(pid: string, role: RoleKey, model: string): Promise<string>;
  makeCard(pid: string, to: "manager" | "worker", text: string): Promise<string>;
  newChat(pid: string): Promise<string>;
  pauseCard(pid: string, taskId: string): Promise<string>;
  pauseAll(pid: string): Promise<string>;
  status(pid: string): string;
}

export interface Command {
  /** the Korean name, shown first */
  name: string;
  /** other names that work too (English) */
  aliases: string[];
  /** the arguments, as shown in the list */
  args: string;
  desc: string;
  /** "team": applies to a chosen team (@팀이름, or the chat's one team); "any": needs no team */
  scope: "team" | "any";
  /** the popup's next-step choices after the words already typed (`done` = the arguments before the one being typed) */
  choices?: (done: string[]) => string[];
  run: (args: string[], rest: string, ctx: CommandCtx) => Promise<Outcome> | Outcome;
}

/** the one-line status of a team: cards in each stage, the 총괄's state, and how many 팀원 are at work */
export function statusLine(name: string, team: { agents: { role: string; status: string }[]; tasks: { stage: string }[] }): string {
  const lead = team.agents.find((a) => a.role === "lead");
  const members = team.agents.filter((a) => a.role !== "lead" && a.status !== "off" && a.status !== "done");
  const working = members.filter((a) => a.status === "work").length;
  const count = (stage: string) => team.tasks.filter((t) => t.stage === stage).length;
  const crew = members.length ? ` · 팀원 ${members.length}명 중 ${working}명 일하는 중` : "";
  return `${name}: 진행 중 ${count("running")} · 적용 대기 ${count("review")} · 대기 ${count("queued")} · 총괄 ${LEAD_WORDS[lead?.status ?? "off"] ?? "퇴근"}${crew}`;
}

const ROLE_PICKS = ["총괄", "팀장", "작업자"];

export const COMMANDS: Command[] = [
  {
    name: "모델",
    aliases: ["model"],
    args: "[총괄|팀장|작업자] [haiku|sonnet|opus]",
    desc: "팀 설정의 역할 모델을 바꿔요 (다음에 출근하는 팀원부터)",
    scope: "team",
    choices: (done) => (done.length === 0 ? ROLE_PICKS : done.length === 1 && ROLE_WORDS[done[0]] ? MODEL_WORDS : []),
    async run(args, _rest, ctx) {
      const [roleWord, model] = args;
      if (!roleWord) return { text: "어느 역할을 바꿀까요? 총괄·팀장·작업자 중에서 골라 주세요.", keep: "/모델 " };
      const role = ROLE_WORDS[roleWord];
      if (!role) return { text: `‘${roleWord}’는 역할 이름이 아니에요. 총괄·팀장·작업자 중에서 골라 주세요.`, keep: "/모델 " };
      if (!model) return { text: `${ROLE_LABEL[role]} 모델을 어느 것으로 바꿀까요? haiku·sonnet·opus 중에서 골라 주세요.`, keep: `/모델 ${roleWord} ` };
      if (!MODEL_WORDS.includes(model)) return { text: `‘${model}’는 모델 이름이 아니에요. haiku·sonnet·opus 중에서 골라 주세요.`, keep: `/모델 ${roleWord} ` };
      const lines = [];
      for (const pid of ctx.targets) lines.push(await ctx.setModel(pid, role, model));
      return { text: lines.join(" / ") };
    },
  },
  {
    name: "팀장",
    aliases: ["manager"],
    args: "[할 일]",
    desc: "할 일을 팀장 카드로 만들어요 (총괄이 팀장에게 넘긴 것과 같아요)",
    scope: "team",
    async run(_args, rest, ctx) {
      if (!rest) return { text: "할 일을 적어 주세요. 예: /팀장 장바구니 버그 고치기", keep: "/팀장 " };
      const lines = [];
      for (const pid of ctx.targets) lines.push(await ctx.makeCard(pid, "manager", rest));
      return { text: lines.join(" / ") };
    },
  },
  {
    name: "작업자",
    aliases: ["worker"],
    args: "[할 일]",
    desc: "할 일을 작업자 카드로 바로 만들어요",
    scope: "team",
    async run(_args, rest, ctx) {
      if (!rest) return { text: "할 일을 적어 주세요. 예: /작업자 로그인 화면 글자 고치기", keep: "/작업자 " };
      const lines = [];
      for (const pid of ctx.targets) lines.push(await ctx.makeCard(pid, "worker", rest));
      return { text: lines.join(" / ") };
    },
  },
  {
    name: "새대화",
    aliases: ["new"],
    args: "",
    desc: "총괄을 새 대화로 시작해요 (인수인계 메모를 남기고, 카드·팀원은 그대로)",
    scope: "team",
    async run(_args, _rest, ctx) {
      const lines = [];
      for (const pid of ctx.targets) lines.push(await ctx.newChat(pid));
      return { text: lines.join(" / ") };
    },
  },
  {
    name: "멈춤",
    aliases: ["stop"],
    args: "[T-번호|전체]",
    desc: "카드의 작업자를 잠시 멈춰요",
    scope: "team",
    choices: (done) => (done.length === 0 ? ["전체"] : []),
    async run(args, _rest, ctx) {
      const [what] = args;
      if (!what) return { text: "어느 카드를 멈출까요? T-번호(예: T-12)나 전체를 적어 주세요.", keep: "/멈춤 " };
      const card = /^(?:t-?)?(\d+)$/i.exec(what);
      const taskId = card ? `T-${card[1]}` : null;
      if (!taskId && what !== "전체") return { text: `‘${what}’는 카드 번호가 아니에요. T-12처럼 쓰거나 전체를 적어 주세요.`, keep: "/멈춤 " };
      const lines = [];
      for (const pid of ctx.targets) lines.push(taskId ? await ctx.pauseCard(pid, taskId) : await ctx.pauseAll(pid));
      return { text: lines.join(" / ") };
    },
  },
  {
    name: "상태",
    aliases: ["status"],
    args: "",
    desc: "진행 중·적용 대기·대기 카드 수와 팀원 상태를 보여줘요",
    scope: "any",
    run(_args, _rest, ctx) {
      const pids = ctx.targets.length ? ctx.targets : ctx.shown;
      if (!pids.length) return { text: "지금 출근한 팀이 없어요." };
      return { text: pids.map((pid) => ctx.status(pid)).join(" / ") };
    },
  },
  {
    name: "도움",
    aliases: ["help"],
    args: "",
    desc: "명령 목록을 보여줘요",
    scope: "any",
    run: () => ({ text: `${COMMANDS.map((c) => `/${c.name}${c.args ? ` ${c.args}` : ""}`).join(" · ")} — 입력칸 맨 앞에 /를 치면 골라 쓸 수 있어요.` }),
  },
];

/** the command with this name or alias (English names match without regard to case) */
export function findCommand(word: string): Command | undefined {
  const w = word.toLowerCase();
  return COMMANDS.find((c) => c.name === word || c.aliases.some((a) => a === w));
}

/** edit distance between two strings (by character) */
function distance(a: string, b: string): number {
  const x = [...a];
  const y = [...b];
  let prev = Array.from({ length: y.length + 1 }, (_, j) => j);
  for (let i = 1; i <= x.length; i++) {
    const cur = [i];
    for (let j = 1; j <= y.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[y.length];
}

/** commands that a mistyped word might have meant (at most three, "/이름" form) */
export function nearestCommands(word: string): string[] {
  const w = word.toLowerCase();
  if (!w) return [];
  const scored = COMMANDS.map((c) => {
    const names = [c.name, ...c.aliases];
    const best = Math.min(...names.map((n) => distance(n.toLowerCase(), w)));
    const near = names.some((n) => n.toLowerCase().includes(w) || w.includes(n.toLowerCase()));
    return { c, score: near ? 0 : best };
  });
  return scored
    .filter((s) => s.score <= Math.max(1, Math.floor([...w].length / 2)))
    .sort((a, b) => a.score - b.score)
    .slice(0, 3)
    .map((s) => `/${s.c.name}`);
}

export type ParseResult = { ok: true; cmd: Command; args: string[]; rest: string } | { ok: false; word: string; near: string[] };

/** "/모델 팀장 opus" → the command, its words and the rest of the text. null when the text is not a command. */
export function parseCommand(text: string): ParseResult | null {
  const t = text.trim();
  if (!t.startsWith("/")) return null;
  const head = /^\/(\S*)/.exec(t)![1];
  // a lone "/" shows the list of commands
  const cmd = head === "" ? findCommand("도움") : findCommand(head);
  if (!cmd) return { ok: false, word: head, near: nearestCommands(head) };
  const rest = t.slice(1 + head.length).trim();
  return { ok: true, cmd, args: rest ? rest.split(/\s+/) : [], rest };
}

/** one line of the popup: what Enter/Tab puts in the box, and what it says */
export interface PopupItem {
  insert: string;
  label: string;
  desc: string;
}

/**
 * The popup for the box's text: the command names while only "/xx" is typed, then the next step
 * (the command's choices) once a space follows the command. Empty when the text is not a command.
 */
export function popupItems(draft: string): PopupItem[] {
  if (!draft.startsWith("/")) return [];
  const space = draft.search(/\s/);
  if (space < 0) {
    const q = draft.slice(1).toLowerCase();
    const hits = COMMANDS.filter((c) => [c.name, ...c.aliases].some((n) => n.toLowerCase().includes(q)));
    const starts = (c: Command) => c.name.startsWith(draft.slice(1)) || c.aliases.some((a) => a.startsWith(q));
    return hits
      .sort((a, b) => Number(starts(b)) - Number(starts(a)))
      .map((c) => ({ insert: c.args ? `/${c.name} ` : `/${c.name}`, label: `/${c.name}`, desc: c.aliases.length ? `${c.desc} (/${c.aliases.join(", /")})` : c.desc }));
  }
  const cmd = findCommand(draft.slice(1, space));
  if (!cmd?.choices) return [];
  const words = draft.slice(space).trim();
  const parts = words ? words.split(/\s+/) : [];
  const typing = !/\s$/.test(draft) && parts.length > 0;
  const done = typing ? parts.slice(0, -1) : parts;
  const partial = typing ? parts[parts.length - 1] : "";
  const prefix = `/${cmd.name}${done.map((w) => ` ${w}`).join("")} `;
  return cmd
    .choices(done)
    .filter((c) => c.startsWith(partial))
    .map((c) => ({ insert: prefix + c + " ", label: c, desc: `${cmd.name} 다음에 고르기` }));
}

/** Enter runs the command instead of inserting when the box already holds exactly what the item would put in */
export const isComplete = (item: PopupItem, draft: string) => item.insert.trim() === draft.trim();
