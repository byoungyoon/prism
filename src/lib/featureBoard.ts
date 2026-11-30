// 팀 탭의 날짜 칸반: 카드들을 '기능 카드'로 묶고, 끝난 기능은 마지막으로 끝난 날의 칸에 놓는다.
import type { Task } from "./api";

export type Feature = {
  /** 가장 먼저 만든 카드의 ID */
  key: string;
  /** 가장 먼저 만든 카드의 제목 */
  title: string;
  /** 만든 순서 */
  cards: Task[];
  /** 마지막으로 바뀐 때 */
  last: number;
  /** '지금' 칸에 둘 것: 아직 안 끝난 카드가 있거나, 마지막 결과가 실패 */
  now: boolean;
};
export type Column = { key: string; label: string; features: Feature[] };

const open = (t: Task) => t.stage === "queued" || t.stage === "running" || t.stage === "review";

/**
 * 한 기능 = `rootOf`가 같은 카드들(이어서 한 일과 그 아래 맡긴 일). 첫 카드 제목이 똑같은 것끼리도 한 기능이다.
 * 새로 바뀐 기능이 앞에 온다.
 */
export function features(tasks: Task[], rootOf: (t: Task) => Task): Feature[] {
  const groups = new Map<string, Task[]>();
  for (const t of tasks) {
    const key = rootOf(t).title.replace(/\s+/g, " ").trim();
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(t);
  }
  return [...groups.values()]
    .map((list) => {
      const cards = [...list].sort((a, b) => a.createdAt - b.createdAt);
      const newest = list.reduce((a, b) => (b.updatedAt > a.updatedAt ? b : a));
      const first = rootOf(cards[0]);
      return { key: first.id, title: first.title, cards, last: newest.updatedAt, now: list.some(open) || newest.stage === "failed" };
    })
    .sort((a, b) => b.last - a.last);
}

const dayKey = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/** 끝난 기능들 → 날짜 칸. 최신 날짜가 앞(왼쪽) */
export function columns(done: Feature[], now = Date.now()): Column[] {
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  const label = (ms: number) => {
    if (dayKey(ms) === dayKey(now)) return "오늘";
    if (dayKey(ms) === dayKey(yesterday.getTime())) return "어제";
    const d = new Date(ms);
    const md = `${d.getMonth() + 1}월 ${d.getDate()}일`;
    return d.getFullYear() === new Date(now).getFullYear() ? md : `${d.getFullYear()}년 ${md}`;
  };
  const days = new Map<string, Column>();
  for (const f of [...done].sort((a, b) => b.last - a.last)) {
    const key = dayKey(f.last);
    if (!days.has(key)) days.set(key, { key, label: label(f.last), features: [] });
    days.get(key)!.features.push(f);
  }
  return [...days.values()];
}

/** 여러 날에 걸친 기능이면 "11/27부터 이어짐" */
export function since(f: Feature): string | null {
  const start = Math.min(...f.cards.map((t) => t.createdAt));
  if (dayKey(start) === dayKey(f.last)) return null;
  const d = new Date(start);
  return `${d.getMonth() + 1}/${d.getDate()}부터 이어짐`;
}
