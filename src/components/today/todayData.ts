// 오늘 패널의 순수 로직: 날짜 키, 끝난·진행 중 카드 구간, 일지(시간대별 묶음), 직접 적는 할 일 저장.
// 화면(TodayPanel)과 떨어져 있어서 node --test로 바로 검사한다.
import type { Task, TeamSnapshot } from "../../lib/api";

const pad = (n: number) => String(n).padStart(2, "0");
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

// ── 일지: 그날 한 일을 시간순으로 (카드 한 장 = 한 줄) ──

export type JournalStatus = "running" | "applied" | "done" | "failed";

export interface JournalItem {
  id: string;
  title: string;
  who: string;
  assignee: string | null;
  teamId: string;
  teamName: string;
  status: JournalStatus;
  /** 시작 시각 (전날 시작했으면 실제 시각 그대로) */
  since: number;
  /** 끝난 시각 (진행 중이면 null) */
  end: number | null;
  summary: string | null;
  /** 다시 한 일('이어서'): 다른 카드로 치되 줄에 표시한다 */
  followUp: boolean;
}

export interface JournalHour {
  hour: number;
  /** "10시" */
  label: string;
  /** 끝난 시각이 최신인 것이 위 */
  items: JournalItem[];
}

export interface Journal {
  /** 지금 하는 중인 카드 (먼저 시작한 순) */
  running: JournalItem[];
  /** 끝난 일을 시간대별로 묶은 것 (최신 시간대가 위) */
  hours: JournalHour[];
  /** 끝난 일 전부 (안 됨 포함) */
  finished: number;
  /** 일지 머리의 한 문장 (숫자로만 만든다) */
  headline: string;
}

/**
 * 하루치 일지. 같은 카드는 한 줄(시작·보고·적용을 합친다). 끝난 카드는 보고 시각 기준으로 시간대에 묶는다.
 * 결과: 적용함(applied가 있고 되돌리지 않음) · 끝남 · 안 됨(failed). 머리 문장은 끝낸 팀·건수, 안 된 건수, 지금 진행 건수, 가장 바쁜 팀.
 */
export function journalOn(teams: TeamSnapshot[], key: string, now: number): Journal {
  const day = dayBounds(key);
  const isToday = key === dayKey(now);
  const seen = new Set<string>();
  const running: JournalItem[] = [];
  const done: JournalItem[] = [];
  for (const team of teams) {
    for (const t of team.tasks) {
      if (seen.has(t.id)) continue;
      seen.add(t.id);
      const base = {
        id: t.id,
        title: cardTitle(t),
        who: whoOf(t),
        assignee: t.assignee ?? null,
        teamId: team.projectId,
        teamName: team.projectName,
        summary: t.summary ?? null,
        followUp: !!t.followOf,
      };
      if (t.stage === "running") {
        if (isToday) running.push({ ...base, status: "running", since: t.startedAt ?? t.createdAt, end: null });
      } else if (t.stage === "done" || t.stage === "failed") {
        const end = t.reportedAt ?? t.updatedAt;
        if (end < day.start || end >= day.end) continue;
        const status: JournalStatus = t.stage === "failed" ? "failed" : t.applied && !t.undone ? "applied" : "done";
        done.push({ ...base, status, since: Math.min(t.startedAt ?? end, end - MIN_BAR), end });
      }
    }
  }
  running.sort((a, b) => a.since - b.since);
  done.sort((a, b) => (b.end ?? 0) - (a.end ?? 0));

  const hours: JournalHour[] = [];
  for (const it of done) {
    const h = new Date(it.end ?? 0).getHours();
    let g = hours.find((x) => x.hour === h);
    if (!g) hours.push((g = { hour: h, label: `${pad(h)}시`, items: [] }));
    g.items.push(it);
  }

  // 머리 문장: 안 된 일은 팀 수·끝낸 건수에 넣지 않는다
  const ok = done.filter((x) => x.status !== "failed");
  const failed = done.length - ok.length;
  const perTeam = new Map<string, { name: string; n: number }>();
  for (const it of ok) {
    const g = perTeam.get(it.teamId) ?? { name: it.teamName, n: 0 };
    g.n++;
    perTeam.set(it.teamId, g);
  }
  let busiest: { name: string; n: number } | null = null;
  for (const g of perTeam.values()) if (!busiest || g.n > busiest.n) busiest = g;

  const when = isToday ? "오늘" : "그날";
  const parts: string[] = [];
  if (ok.length > 0) parts.push(`${when} ${perTeam.size}개 팀에서 ${ok.length}건 끝냄`);
  if (failed > 0) parts.push(`${failed}건 안 됨`);
  if (running.length > 0) parts.push(`지금 ${running.length}건 진행 중`);
  if (busiest) parts.push(`가장 바쁜 팀 ${busiest.name}`);
  const headline = parts.length > 0 ? parts.join(" · ") : isToday ? "오늘 기록된 일이 아직 없어요" : "이날 기록된 일이 없어요";

  return { running, hours, finished: done.length, headline };
}

export interface OpenCard {
  task: Task;
  who: string;
  stage: OpenStage;
  label: string;
  teamId: string;
  teamName: string;
}
export type OpenStage = "running" | "review" | "queued";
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

// ── 직접 적는 할 일 (날짜별, 앱을 다시 켜도 남도록 localStorage) ──

export interface Todo {
  id: string;
  text: string;
  done: boolean;
  /** 체크한 시각 */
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

/** 그날 체크된 할 일 (한 일 목록) */
export const doneTodos = (map: TodoMap, key: string) =>
  (map[key] ?? []).filter((t) => t.done && t.doneAt != null).sort((a, b) => (a.doneAt ?? 0) - (b.doneAt ?? 0));
