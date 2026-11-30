// 끝난 일의 흐름도: 카드를 끝난 날짜별로 묶고, 같은 날 이어서 한 카드(follow_up)는 한 줄기로 잇는다.
import type { Task } from "./api";

/** 흐름도의 한 줄기: 첫 카드와, 같은 날 그 일을 이어서 한 카드들(한 순서대로). `head.followOf`가 있으면 다른 날 일에서 이어진 것 */
export type Chain = { head: Task; rest: Task[] };
export type Day = { key: string; label: string; summary: string; chains: Chain[]; recent: boolean };

const keyOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

const short = (title: string) => (title.length > 18 ? `${title.slice(0, 17).trimEnd()}…` : title);

/** "이날: 슬랙 연결, 보고 묶기 등 3건": 카드 제목을 이어 붙인다. 새로 시작한 일의 제목이 먼저 */
function summaryOf(chains: Chain[]) {
  const cards = chains.flatMap((c) => [c.head, ...c.rest]);
  const heads = [...chains].sort((a, b) => a.head.updatedAt - b.head.updatedAt).map((c) => c.head);
  const names = [...new Set(heads.map((t) => short(t.title)))].slice(0, 2);
  return `이날: ${names.join(", ")}${cards.length > names.length ? " 등" : ""} ${cards.length}건`;
}

/** 끝난 카드들 → 날짜 묶음 (새 날짜가 위). `recent`: 오늘·어제, 그리고 맨 위 묶음은 펼쳐 둔다 */
export function timeline(cards: Task[], now = Date.now()): Day[] {
  const today = new Date(now);
  const before = new Date(now);
  before.setDate(before.getDate() - 1);
  const label = (d: Date) => {
    if (keyOf(d) === keyOf(today)) return "오늘";
    if (keyOf(d) === keyOf(before)) return "어제";
    const md = `${d.getMonth() + 1}월 ${d.getDate()}일`;
    return d.getFullYear() === today.getFullYear() ? md : `${d.getFullYear()}년 ${md}`;
  };
  const days = new Map<string, Task[]>();
  for (const t of cards) {
    const k = keyOf(new Date(t.updatedAt));
    if (!days.has(k)) days.set(k, []);
    days.get(k)!.push(t);
  }
  return [...days]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([key, list], i) => {
      const byId = new Map(list.map((t) => [t.id, t]));
      const headOf = (t: Task) => {
        let cur = t;
        for (let n = 0; n < list.length; n++) {
          const up = byId.get(cur.followOf ?? "");
          if (!up) break;
          cur = up;
        }
        return cur;
      };
      const chains = new Map<Task, Task[]>();
      for (const t of [...list].sort((a, b) => a.createdAt - b.createdAt)) {
        const head = headOf(t);
        if (!chains.has(head)) chains.set(head, []);
        if (head !== t) chains.get(head)!.push(t);
      }
      const last = (c: Chain) => Math.max(c.head.updatedAt, ...c.rest.map((t) => t.updatedAt));
      const made = [...chains].map(([head, rest]) => ({ head, rest })).sort((a, b) => last(b) - last(a));
      const name = label(new Date(list[0].updatedAt));
      return { key, label: name, summary: summaryOf(made), chains: made, recent: i === 0 || name === "오늘" || name === "어제" };
    });
}
