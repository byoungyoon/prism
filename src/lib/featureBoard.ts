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

// ── 진행률과 남은 시간 ───────────────────────────────────

export type Eta = {
  /** 막대에 채울 정도 (0–100). 근거가 없으면 null */
  percent: number | null;
  /** 퍼센트 글자: "60%", 짐작이면 "약 40%". 근거가 없으면 null */
  label: string | null;
  /** "약 5분 남음" · "예상보다 길어지는 중" · "예상 중" */
  left: string;
  /** 팀원이 알려 준 지금 하는 일 한마디 */
  note: string | null;
  /** 팀원이 알린 값이 아니라 시간으로 짐작한 값 */
  guess: boolean;
};

const MIN = 60_000;
/** 예상을 넘긴 막대를 올릴 때 기준으로 삼는 가장 짧은 전체 시간 (시작하자마자 알린 값으로는 막대가 확 뛰지 않게) */
const SLOWEST = 5 * MIN;
export const OVERDUE = "예상보다 길어지는 중";

/**
 * 예상 시간(`total`)을 넘긴 뒤의 막대: 알린 값(`from`)에서 시간이 갈수록 점점 느리게 95%로 다가간다.
 * 알린 값보다 내려가지 않는다.
 */
const creep = (from: number, spent: number, total: number) => (spent > total ? Math.max(from, Math.round(from + (95 - from) * (1 - total / spent))) : from);
const startOf = (t: Pick<Task, "startedAt" | "createdAt">) => t.startedAt ?? t.createdAt;

/** 끝난(보고한) 카드들이 걸린 시간의 가운데 값. 최근 것 위주, 같은 역할(팀장·작업자)이 넉넉하면 그것만 */
export function typicalTime(t: Pick<Task, "role">, all: Task[]): number | null {
  const took = (list: Task[]) =>
    list
      .filter((x) => x.reportedAt && x.stage !== "failed")
      .sort((a, b) => b.reportedAt! - a.reportedAt!)
      .slice(0, 15)
      .map((x) => x.reportedAt! - startOf(x))
      .filter((ms) => ms >= 30_000);
  const same = took(all.filter((x) => x.role === t.role));
  const list = (same.length >= 3 ? same : took(all)).sort((a, b) => a - b);
  if (!list.length) return null;
  const mid = Math.floor(list.length / 2);
  return list.length % 2 ? list[mid] : (list[mid - 1] + list[mid]) / 2;
}

/** "약 5분 남음", "약 1시간 20분 남음" */
export function leftWords(ms: number): string {
  if (ms < 1.5 * MIN) return "곧 끝나요";
  const m = Math.round(ms / MIN);
  if (m < 60) return `약 ${m}분 남음`;
  const h = Math.floor(m / 60);
  const r = Math.round((m % 60) / 10) * 10;
  if (r === 60) return `약 ${h + 1}시간 남음`;
  return r ? `약 ${h}시간 ${r}분 남음` : `약 ${h}시간 남음`;
}

/** 막대가 한참 남았는데 "곧 끝나요"라고 하지 않는다 */
const honest = (left: number, percent: number) => (left < 1.5 * MIN && percent < 70 ? "예상 중" : leftWords(left));

/**
 * 진행 중인 카드가 어디쯤이고 얼마나 남았는지. 팀원이 알려 준 퍼센트가 있으면 그것과 걸린 시간으로,
 * 없으면 지난 카드들이 보통 걸린 시간으로 대략 짐작한다. 100%는 팀원이 그렇게 알렸을 때만 보인다.
 */
export function eta(t: Task, all: Task[], now = Date.now()): Eta | null {
  if (t.stage !== "running") return null;
  const start = startOf(t);
  const spent = Math.max(0, now - start);
  const p = t.progress;
  const note = p?.note ?? null;
  if (p && p.percent >= 100) return { percent: 100, label: "100%", left: "마무리하는 중", note, guess: false };
  // 지난 카드들이 보통 걸린 시간
  const usual = typicalTime(t, all.filter((x) => x.id !== t.id));
  if (p && p.percent > 0) {
    // 알린 때까지 걸린 시간으로 전체를 어림하고, 지금까지 흐른 시간을 뺀다
    const total = Math.max(0, p.at - start) / (p.percent / 100);
    const left = total - spent;
    // 예상을 넘겼으면 알린 값은 오래된 것: 시간이 흐른 만큼 막대를 천천히 올리고 짐작이라고 밝힌다
    const percent = left > 0 ? p.percent : creep(p.percent, spent, Math.max(total, usual ?? 0, SLOWEST));
    const guess = percent > p.percent;
    return { percent, label: guess ? `약 ${percent}%` : `${percent}%`, left: left > 0 ? honest(left, percent) : OVERDUE, note, guess };
  }
  // 아직 알린 게 없거나 0%: 보통 걸린 시간으로
  const told = !!p;
  if (!usual) return { percent: told ? 0 : null, label: told ? "0%" : null, left: "예상 중", note, guess: !told };
  const left = usual - spent;
  if (told) {
    const percent = creep(0, spent, Math.max(usual, SLOWEST));
    return { percent, label: percent > 0 ? `약 ${percent}%` : "0%", left: left > 0 ? honest(left, percent) : OVERDUE, note, guess: percent > 0 };
  }
  // 짐작은 95%에서 멈춘다: 다 됐다고 말하는 건 팀원뿐
  const guessed = Math.min(95, Math.round((spent / usual) * 100));
  return { percent: guessed, label: `약 ${guessed}%`, left: left > 0 ? honest(left, guessed) : OVERDUE, note, guess: true };
}
