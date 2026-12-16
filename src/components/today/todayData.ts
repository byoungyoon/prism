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
  start: number;
  end: number;
  running: boolean;
}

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
      const base = { id: t.id, title: t.title, who, color: colorOf(who) };
      if (t.stage === "done") {
        const end = t.reportedAt ?? t.updatedAt;
        const start = Math.min(t.startedAt ?? end, end - MIN_BAR);
        const c = clipTo(start, Math.max(end, start + MIN_BAR), day);
        if (c) done.push({ ...base, ...c, running: false });
      } else if (t.stage === "running" && isToday) {
        const start = t.startedAt ?? t.createdAt;
        const c = clipTo(start, Math.max(now, start + MIN_BAR), day);
        if (c) running.push({ ...base, ...c, running: true });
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

/** 진행 중·대기 중·검토 대기 카드 (오늘 해야 할 일 자동 목록) */
export const openCards = (teams: TeamSnapshot[]): { task: Task; who: string; label: string }[] =>
  teams
    .flatMap((team) => team.tasks)
    .filter((t) => t.stage === "queued" || t.stage === "running" || t.stage === "review")
    .sort((a, b) => a.createdAt - b.createdAt)
    .map((task) => ({
      task,
      who: whoOf(task),
      label: task.stage === "running" ? "진행 중" : task.stage === "review" ? "검토 대기" : "대기",
    }));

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

/** 시간축 범위(정시 단위). 기본 08~22시, 그 밖의 막대가 있으면 넓힌다. */
export function hourRange(key: string, spans: { start: number; end: number }[], now: number): { from: number; to: number } {
  const day = dayBounds(key);
  let from = 8;
  let to = 22;
  const extend = (t: number) => {
    const h = Math.floor((t - day.start) / HOUR);
    const hc = Math.ceil((t - day.start) / HOUR);
    if (h < from) from = h;
    if (hc > to) to = hc;
  };
  for (const s of spans) {
    extend(s.start);
    extend(s.end);
  }
  if (key === dayKey(now)) extend(now);
  return { from: Math.max(0, from), to: Math.min(24, to) };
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
