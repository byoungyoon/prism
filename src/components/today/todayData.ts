// 오늘 패널의 순수 로직: 날짜 키, 끝난·진행 중 카드 구간, 시간표 칸 배치, 직접 적는 할 일 저장.
// 화면(TodayPanel)과 떨어져 있어서 node --test로 바로 검사한다.
import type { Task, TeamSnapshot } from "../../lib/api";

const pad = (n: number) => String(n).padStart(2, "0");
const HOUR = 3_600_000;
const MIN_BAR = 60_000;

/** 로컬 날짜 키 "YYYY-MM-DD" */
export const dayKey = (t: number | Date = Date.now()) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

/** 날짜 키의 하루 구간 [시작, 끝) (밀리초, 로컬 자정 기준) */
export const dayBounds = (key: string) => {
  const [y, m, d] = key.split("-").map(Number);
  return { start: new Date(y, m - 1, d).getTime(), end: new Date(y, m - 1, d + 1).getTime() };
};

export interface Bar {
  id: string;
  title: string;
  who: string;
  /** 같은 팀원이면 같은 색 */
  color: string;
  teamId: string;
  teamName: string;
  start: number;
  end: number;
  running: boolean;
  /** 전날 시작한 카드: 막대는 그날 0시(잘린 시작)부터 그린다 */
  fromPrev: boolean;
  /** 맡은 팀원의 id (고양이 이름을 찾는 데 쓴다) */
  assignee: string | null;
  role: string | null;
  /** 보고 내용 (막대를 누르면 첫 몇 줄을 보여 준다) */
  summary: string | null;
}

const VAGUE_TITLES = new Set(["작업", "작업 카드", "카드", "태스크", "task", "todo", "-"]);

/**
 * 카드 제목. 비었거나 '작업'처럼 뜻 없는 제목이면 목표(goal)의 첫 줄을 대신 쓴다.
 */
export function cardTitle(t: { title?: string | null; goal?: string | null }): string {
  const title = (t.title ?? "").trim();
  if (title && !VAGUE_TITLES.has(title.toLowerCase())) return title;
  const first = (t.goal ?? "")
    .split("\n")
    .map((s) => s.trim())
    .find(Boolean);
  return first ?? (title || "(제목 없음)");
}

/** 보고·사유 글의 첫 줄 (없으면 빈 문자열) */
export const firstLine = (s: string | null | undefined) => (s ?? "").split("\n").map((x) => x.trim()).find(Boolean) ?? "";

const colorOf = (who: string) => {
  let h = 0;
  for (const c of who) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return `hsl(${h % 360} 62% 56%)`;
};

const whoOf = (t: Task) => t.who ?? t.assignee ?? "팀원";

/** 구간을 하루 안으로 자른다. 겹치지 않으면 null */
const clipTo = (s: number, e: number, day: { start: number; end: number }) => {
  const a = Math.max(s, day.start);
  const b = Math.min(e, day.end);
  return b > a ? { start: a, end: b } : null;
};

/**
 * 그날의 카드 막대. 끝난 카드는 시작~끝(보고 시각), 진행 중인 카드는 시작~지금(오늘만).
 * 시작 시각이 없던 옛 카드는 끝 시각 한 점(1분)으로 둔다.
 */
export function barsOn(teams: TeamSnapshot[], key: string, now: number): { done: Bar[]; running: Bar[] } {
  const day = dayBounds(key);
  const isToday = key === dayKey(now);
  const done: Bar[] = [];
  const running: Bar[] = [];
  for (const team of teams) {
    for (const t of team.tasks) {
      const who = whoOf(t);
      const base = {
        id: t.id,
        title: cardTitle(t),
        who,
        color: colorOf(who),
        teamId: team.projectId,
        teamName: team.projectName,
        assignee: t.assignee ?? null,
        role: t.role ?? null,
        summary: t.summary ?? null,
      };
      if (t.stage === "done") {
        const end = t.reportedAt ?? t.updatedAt;
        const start = Math.min(t.startedAt ?? end, end - MIN_BAR);
        const c = clipTo(start, Math.max(end, start + MIN_BAR), day);
        if (c) done.push({ ...base, ...c, running: false, fromPrev: start < day.start });
      } else if (t.stage === "running" && isToday) {
        const start = t.startedAt ?? t.createdAt;
        const c = clipTo(start, Math.max(now, start + MIN_BAR), day);
        if (c) running.push({ ...base, ...c, running: true, fromPrev: start < day.start });
      }
    }
  }
  done.sort((a, b) => a.start - b.start);
  return { done, running };
}

/** 끝난 카드가 있는 날 키들 (달력 점) */
export function doneDays(teams: TeamSnapshot[]): Set<string> {
  const out = new Set<string>();
  for (const team of teams)
    for (const t of team.tasks) if (t.stage === "done") out.add(dayKey(t.reportedAt ?? t.updatedAt));
  return out;
}

export type OpenStage = "running" | "review" | "queued";
export interface OpenCard {
  task: Task;
  who: string;
  stage: OpenStage;
  label: string;
  teamId: string;
  teamName: string;
}
export interface OpenTeam {
  teamId: string;
  teamName: string;
  items: OpenCard[];
  /** 진행 중 카드가 있는 팀 */
  running: boolean;
}

const OPEN_RANK: Record<OpenStage, number> = { running: 0, review: 1, queued: 2 };
const OPEN_LABEL: Record<OpenStage, string> = { running: "진행 중", review: "검토 대기", queued: "대기" };

/** 진행 중·검토 대기·대기 카드를 팀별로 묶는다 (팀 안은 진행 중 → 검토 대기 → 대기, 같으면 먼저 만든 순) */
export function openByTeam(teams: TeamSnapshot[]): OpenTeam[] {
  const out = new Map<string, OpenTeam>();
  const all = teams.flatMap((team) =>
    team.tasks
      .filter((t): t is Task & { stage: OpenStage } => t.stage === "queued" || t.stage === "running" || t.stage === "review")
      .map((task) => ({ task, who: whoOf(task), stage: task.stage, label: OPEN_LABEL[task.stage], teamId: team.projectId, teamName: team.projectName })),
  );
  all.sort((a, b) => OPEN_RANK[a.stage] - OPEN_RANK[b.stage] || a.task.createdAt - b.task.createdAt);
  for (const c of all) {
    let g = out.get(c.teamId);
    if (!g) out.set(c.teamId, (g = { teamId: c.teamId, teamName: c.teamName, items: [], running: false }));
    g.items.push(c);
    if (c.stage === "running") g.running = true;
  }
  // 팀 순서는 프로젝트 탭 순서
  const order = new Map(teams.map((t, i) => [t.projectId, i]));
  return [...out.values()].sort((a, b) => (order.get(a.teamId) ?? 0) - (order.get(b.teamId) ?? 0));
}

/** 팀원이 '나를 기다려요'로 올린 질문(아직 답이 없는 escalation 메시지) */
export interface WaitingAsk {
  key: string;
  teamId: string;
  teamName: string;
  agentId: string;
  text: string;
  at: number;
}

export function waitingByTeam(teams: TeamSnapshot[]): WaitingAsk[] {
  return teams.flatMap((team) =>
    (team.chat ?? [])
      .filter((m) => m.kind === "escalation" && m.escalation != null && m.escalation.answer == null)
      .map((m) => ({
        key: `${team.projectId}:${m.id}`,
        teamId: team.projectId,
        teamName: team.projectName,
        agentId: m.escalation?.agentId ?? "",
        text: firstLine(m.text) || "팀원이 물어봐요",
        at: m.at,
      })),
  );
}

/** 막대를 겹치지 않게 줄(lane)에 나눈다. lanes는 전체 줄 수 */
export function layoutLanes<T extends { start: number; end: number }>(items: T[]): (T & { lane: number; lanes: number })[] {
  const sorted = [...items].sort((a, b) => a.start - b.start);
  const ends: number[] = [];
  const placed = sorted.map((it) => {
    let lane = ends.findIndex((e) => e <= it.start);
    if (lane < 0) lane = ends.length;
    ends[lane] = it.end;
    return { ...it, lane };
  });
  return placed.map((it) => ({ ...it, lanes: Math.max(1, ends.length) }));
}

const PAD = 30 * 60_000;

/**
 * 시간축 범위: 그날 실제 일이 있는 구간만. 앞은 첫 일 30분 전, 뒤는 마지막 일 30분 뒤(오늘이면 지금까지).
 * 전날부터 이어진 막대는 시작 시각을 범위 계산에 넣지 않는다(왼쪽 끝 ◀ 표시로 그린다). 막대가 없으면 null.
 */
export function ganttRange(bars: Bar[], key: string, now: number): { from: number; to: number } | null {
  if (bars.length === 0) return null;
  const day = dayBounds(key);
  const anchored = bars.filter((b) => !b.fromPrev);
  const pool = anchored.length ? anchored : bars;
  let from = Math.min(...pool.map((b) => b.start));
  const last = Math.max(...pool.map((b) => b.end));
  // 오늘이면 끝은 지금(진행 중 막대가 늘어난 끝), 아니면 마지막 일 30분 뒤
  const to0 = last + PAD;
  from = Math.max(day.start, from - PAD);
  let to = Math.min(day.end, key === dayKey(now) ? Math.max(to0, now) : to0);
  if (to - from < HOUR) to = Math.min(day.end, from + HOUR);
  return { from, to };
}

export interface GanttMember {
  who: string;
  color: string;
  /** 겹치는 막대는 옆 줄로 나뉜다 (lanes: 이 팀원의 줄 수) */
  lanes: number;
  bars: (Bar & { lane: number; lanes: number })[];
}
export interface GanttTeam {
  teamId: string;
  teamName: string;
  count: number;
  /** 팀의 막대 전부 (접힌 줄에 한 줄로 합쳐 그린다) */
  bars: Bar[];
  /** 지금 일하는 카드가 있는 팀 */
  live: boolean;
  members: GanttMember[];
}

/** 막대를 팀 → 팀원 순으로 묶는다 (팀원 줄은 처음 일한 순) */
export function ganttTeams(bars: Bar[]): GanttTeam[] {
  const teams = new Map<string, { teamName: string; byWho: Map<string, Bar[]>; all: Bar[] }>();
  for (const b of bars) {
    let t = teams.get(b.teamId);
    if (!t) teams.set(b.teamId, (t = { teamName: b.teamName, byWho: new Map(), all: [] }));
    t.all.push(b);
    const list = t.byWho.get(b.who) ?? [];
    list.push(b);
    t.byWho.set(b.who, list);
  }
  return [...teams].map(([teamId, t]) => {
    const members = [...t.byWho].map(([who, list]) => {
      const laid = layoutLanes(list);
      return { who, color: list[0].color, lanes: Math.max(1, ...laid.map((x) => x.lanes)), bars: laid };
    });
    members.sort((a, b) => Math.min(...a.bars.map((x) => x.start)) - Math.min(...b.bars.map((x) => x.start)));
    return { teamId, teamName: t.teamName, count: t.all.length, bars: t.all, live: t.all.some((b) => b.running), members };
  });
}

// ── 직접 적는 할 일 (날짜별, 앱을 다시 켜도 남도록 localStorage) ──

export interface Todo {
  id: string;
  text: string;
  done: boolean;
  /** 체크한 시각 (시간표에 점으로 찍힌다) */
  doneAt: number | null;
}

export type TodoMap = Record<string, Todo[]>;
export const TODO_KEY = "prism.todos";

export function parseTodos(raw: string | null): TodoMap {
  if (!raw) return {};
  try {
    const obj = JSON.parse(raw) as unknown;
    if (typeof obj !== "object" || obj === null || Array.isArray(obj)) return {};
    const out: TodoMap = {};
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      if (Array.isArray(v)) out[k] = v.filter((x): x is Todo => typeof x?.text === "string" && typeof x?.id === "string");
    }
    return out;
  } catch {
    return {};
  }
}

export const addTodo = (map: TodoMap, key: string, text: string, id: string): TodoMap => {
  const t = text.trim();
  if (!t) return map;
  return { ...map, [key]: [...(map[key] ?? []), { id, text: t, done: false, doneAt: null }] };
};

export const toggleTodo = (map: TodoMap, key: string, id: string, now: number): TodoMap => ({
  ...map,
  [key]: (map[key] ?? []).map((t) => (t.id === id ? { ...t, done: !t.done, doneAt: t.done ? null : now } : t)),
});

export const removeTodo = (map: TodoMap, key: string, id: string): TodoMap => ({
  ...map,
  [key]: (map[key] ?? []).filter((t) => t.id !== id),
});

/** 그날 체크된 할 일 (시간표의 점, 한 일 목록) */
export const doneTodos = (map: TodoMap, key: string) =>
  (map[key] ?? []).filter((t) => t.done && t.doneAt != null).sort((a, b) => (a.doneAt ?? 0) - (b.doneAt ?? 0));
