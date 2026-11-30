// 팀 탭의 날짜 칸반: 카드들을 '기능 카드'로 묶고, 끝난 기능은 마지막으로 끝난 날의 칸에 놓는다.
import type { Agent, Task } from "./api";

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

// ── 한 줄 요약 (AI 없이 보고 문장을 다듬는다) ─────────────

/** 무엇이 바뀌었는지 알려주지 않는 상투적인 문장 (끝의 마침표는 뗀 채로 본다) */
const NOISE = [
  /^(요청하신\s*)?((.*\s)?(작업|일)(을|은|도)?\s*)?(모두\s*|다\s*)?(마쳤|끝냈|끝났|마무리했|완료했|완료됐|완료되었|완료하였)(어요|습니다|음|다)$/,
  /^((요청하신\s*)?(작업|일)\s*)?(을\s*)?(완료|끝|다 됐어요|다 했어요)$/,
  /확인(해\s*(주세요|보세요|줘)|하세요|하시면 돼요|할 수 있(어요|습니다)|해 보면 돼요|이 필요해요|\s*부탁(해요|드려요|드립니다))$/,
  /(적용해|검토해|살펴봐)\s*(주세요|줘)$/,
  /(테스트|검사|빌드|tsc|test).*(통과|성공)(했어요|했습니다|해요|함)?$/i,
  /(커밋(했|해\s*뒀|함)|(merge|머지|합치기)[^,.]*(안 했|않았|하지 않))/i,
];

// 한글 음절 = 0xAC00 + (초성*21 + 중성)*28 + 받침
const HANGUL = 0xac00;
const split = (c: string) => {
  const n = c.charCodeAt(0) - HANGUL;
  return { head: Math.floor(n / 28), tail: n % 28 };
};
const withTail = (c: string, tail: number) => String.fromCharCode(HANGUL + split(c).head * 28 + tail);
const [NONE, M, RIEUL, RIEUL_M, SS] = [0, 16, 8, 10, 20];
const SPECIAL: Record<string, string> = { 했: "함", 였: "임", 있: "있음", 썼: "씀", 컸: "큼", 껐: "끔", 떴: "뜸", 켰: "켬", 폈: "폄" };
/** 줄어든 모음을 줄기의 모음으로: ㅕ→ㅣ(고쳤→고침), ㅝ→ㅜ(키웠→키움), ㅙ→ㅚ(됐→됨), ㅘ→ㅗ(봤→봄) */
const VOWEL: Record<number, number> = { 6: 20, 14: 13, 10: 11, 9: 8 };

/** 지난 일을 말하는 끝맺음을 짧게: "키웠어요" → "키움", "만들었습니다" → "만듦". 다른 말투는 그대로 둔다. */
export function shortEnding(text: string): string {
  const m = text.match(/^(.*?)([가-힣])(어요|습니다|어|다)$/);
  if (!m || split(m[2]).tail !== SS || m[2] === "겠") return text;
  const [, before, past] = m;
  if (SPECIAL[past]) return before + SPECIAL[past];
  const prev = before.slice(-1);
  const stem = before.slice(0, -1);
  const hangul = /[가-힣]/.test(prev);
  if ((past === "었" || past === "았") && hangul) {
    if (split(prev).tail === RIEUL) return stem + withTail(prev, RIEUL_M);
    if (split(prev).tail === NONE) return stem + withTail(prev, M);
    return `${before}음`;
  }
  // 누르다·고르다: "눌렀" → "누름"
  if ((past === "렀" || past === "랐") && hangul && split(prev).tail === RIEUL) return `${stem}${withTail(prev, NONE)}름`;
  const { head } = split(past);
  const vowel = Math.floor(head % 21);
  return before + String.fromCharCode(HANGUL + (Math.floor(head / 21) * 21 + (VOWEL[vowel] ?? vowel)) * 28 + M);
}

/** 보고 글에서 "무엇을 했다" 한 줄. 상투적인 문장만 있으면 카드 제목. */
export function doneLine(t: Pick<Task, "title" | "summary">): string {
  const sentences = (t.summary ?? "")
    .replace(/ — (브랜치 |확인 후 complete_task)[\s\S]*$/, "")
    .split("\n")
    // 제목 줄("## 요약", "바뀐 점:")은 건너뛴다
    .filter((l) => !/^\s*#{1,6}\s|[:：]\s*(\*\*)?\s*$/.test(l))
    .map((l) => l.replace(/^\s*(>|[-*+•]|\d+\.)\s+/, "").replace(/\*\*|__|`/g, "").replace(/^\s*(T-\d+|완료|요약)\s*[:：]\s*/, ""))
    .flatMap((l) => l.split(/(?<=[.!?。])\s+/))
    .map((x) => x.trim().replace(/[.!。\s]+$/, ""))
    .filter((x) => /[가-힣A-Za-z]/.test(x));
  const told = sentences.find((x) => !NOISE.some((r) => r.test(x)));
  return told ? shortEnding(told.replace(/([었았])(고,)/g, "$2")) : t.title;
}

// ── 상태 글자와 흐름도 단계 ───────────────────────────────

export type State = { word: string; problem: boolean };

const WORD: Record<Task["stage"], string> = { queued: "차례 기다림", running: "하는 중", review: "확인 기다림", done: "완료", failed: "실패" };

/** 상태를 쉬운 말로. 문제만 색으로 표시한다 */
export function stateOf(t: Pick<Task, "stage" | "assignee">, agents: Pick<Agent, "id" | "status">[]): State {
  if (t.stage === "failed") return { word: WORD.failed, problem: true };
  if (t.stage === "running" && agents.find((a) => a.id === t.assignee)?.status === "block") return { word: "막힘", problem: true };
  return { word: WORD[t.stage], problem: false };
}

/** 문제가 먼저, 그다음 하는 중, 확인 기다림, 차례 기다림, 끝난 것 */
const ORDER: Record<Task["stage"], number> = { failed: 0, running: 1, review: 2, queued: 3, done: 4 };
const rank = (t: Task, agents: Pick<Agent, "id" | "status">[]) => (stateOf(t, agents).problem ? 0 : ORDER[t.stage]);

/** 기능이 지금 어디쯤인지 말해 주는 카드: 가장 급한 것, 같으면 새것 */
export const leading = (f: Feature, agents: Pick<Agent, "id" | "status">[]) =>
  [...f.cards].sort((a, b) => rank(a, agents) - rank(b, agents) || b.updatedAt - a.updatedAt)[0];

/** '지금' 칸은 급한 순서, 나머지는 새로 바뀐 순서 */
export const byUrgency = (list: Feature[], agents: Pick<Agent, "id" | "status">[]) =>
  [...list].sort((a, b) => (a.now && b.now ? rank(leading(a, agents), agents) - rank(leading(b, agents), agents) : 0) || b.last - a.last);

/** 끝난 기능 카드의 앞면: 가장 최근에 남긴 보고의 한 줄 */
export function featureLine(f: Feature): string {
  const newest = [...f.cards].sort((a, b) => b.updatedAt - a.updatedAt);
  return doneLine(newest.find((t) => t.stage === "done" && t.summary) ?? newest[0]);
}

/** 흐름도의 한 단계. 끝난 일은 한 일 한 줄, 아직 안 끝난 일(실패 포함)은 제목과 상태 */
export type Step = { id: string; at: number; text: string; state?: State };

export function steps(f: Feature, agents: Pick<Agent, "id" | "status">[]): Step[] {
  return [...f.cards]
    .sort((a, b) => a.updatedAt - b.updatedAt)
    .map((t) => (t.stage === "done" ? { id: t.id, at: t.updatedAt, text: doneLine(t) } : { id: t.id, at: t.updatedAt, text: t.title, state: stateOf(t, agents) }));
}
