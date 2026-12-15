// 팀 탭의 '내가 시킨 일' 히스토리: 채팅에서 내가 한 요청 하나가 한 줄. 최신이 위, 날짜마다 구분선.
// 같은 요청에서 나간 카드는 채팅의 작업 카드(workGroups)와 똑같이 묶고, 그 아래 맡긴 일도 함께 붙인다.
// 최종 요약은 채팅에 올라온 보고에서 뽑는다 — 보고가 오면 여기에 저절로 쌓인다.
// 채팅이 잘려 요청을 못 찾는 옛 카드는 기능(첫 카드) 단위로 묶어 아래에 이어 붙인다.
import type { Agent, ChatMsg, Task } from "./api";
import { workGroups } from "./chatFlow.ts";
import { newCardTest } from "./newCard.ts";
import { doneLine, features, stateOf } from "./featureBoard.ts";

export type Status = "run" | "need" | "done";
export const STATUS_WORD: Record<Status, string> = { run: "진행 중", need: "확인 필요", done: "적용됨" };

/** 내가 해 줄 일 하나: 답하기 · 적용하기 · 결과 보기 */
export type Waiting = {
  kind: "answer" | "apply" | "result";
  /** 버튼을 누르면 가는 카드 */
  task: Task;
  /** 무엇을 하면 되는지 한 줄 */
  line: string;
};

export type Request = {
  key: string;
  /** 일의 짧은 이름: 첫 카드 제목 (카드가 없으면 내가 한 말) */
  title: string;
  /** 내가 한 말 (옛 일은 첫 카드 제목) */
  said: string;
  /** 시킨 때 */
  at: number;
  /** 이 요청으로 나간 카드들, 만든 순서 */
  cards: Task[];
  status: Status;
  /** 최종 보고 요약 (카드가 여럿이면 합친 한 덩어리). 아직 보고가 없으면 null */
  summary: string | null;
  /** 채팅에서 찾은 요청이 아니라 카드로만 남은 옛 일 */
  old: boolean;
  /** 막힌(또는 실패한) 카드가 있으면 그 카드와 이유·할 수 있는 행동. 없으면 null */
  block: Block | null;
  /** 내가 해 줄 일이 있으면 (나를 기다려요 묶음). 없으면 null */
  waiting: Waiting | null;
  /** 마지막으로 소식이 온 때 (카드 변화·팀원 알림 중 가장 새것) */
  lastAt: number;
};

/** 이 시간 동안 소식이 없는 진행 중인 일은 '멈춘 것 같아요'로 따로 보인다 */
export const STALE_MS = 20 * 60_000;

/** 막힌 카드 하나: 왜 막혔는지 한 줄과, 사용자가 할 수 있는 행동을 정하는 데 쓴다 */
export type Block = {
  task: Task;
  /** 이유 한 줄: 답해야 할 질문 > 고장 알림 > 실패 요약 > 마지막 보고 > 마지막 기록. 없으면 null */
  reason: string | null;
  /** 카드에 답해야 할 질문(escalate)이 남아 있다 */
  ask: boolean;
  /** 멈춘 팀원 id (다시 시작 대상). 질문이 있거나 멈춘 사람이 없으면 null */
  stuckId: string | null;
};

type Who = Pick<Agent, "id" | "name" | "role" | "taskId" | "status" | "stuck" | "limitWait" | "lastNote">;

const open = (t: Task) => t.stage === "queued" || t.stage === "running";

/** 카드들이 지금 어디쯤인지 쉬운 말 하나로: 막힘·실패·적용 대기가 있으면 확인 필요, 하는 중이면 진행 중 */
export function statusOf(cards: Task[], agents: Who[]): Status {
  if (cards.some((t) => t.stage === "failed" || stateOf(t, agents).problem)) return "need";
  if (cards.some(open)) return "run";
  if (cards.some((t) => t.stage === "review")) return "need";
  return "done";
}

/** 요청의 최종 요약 한 문장: 채팅에 올라온 보고와 보고 글 없는 끝난 카드 중 가장 새것 (여러 조각을 이어 붙이지 않는다) */
export function summaryOf(cards: Task[], chat: ChatMsg[]): string | null {
  const ids = new Set(cards.map((t) => t.id));
  const newest = new Map<string, ChatMsg>();
  for (const m of chat) {
    if (m.kind !== "report") continue;
    for (const id of m.batch?.length ? m.batch : m.taskIds) if (ids.has(id)) newest.set(id, m);
  }
  const msgs = [...new Set(newest.values())];
  const cand: { at: number; text: string }[] = msgs.map((m) => ({ at: m.at, text: doneLine({ title: "", summary: m.text }) }));
  for (const t of cards) if (!newest.has(t.id) && t.stage === "done" && t.summary) cand.push({ at: t.updatedAt, text: doneLine(t) });
  cand.sort((a, b) => b.at - a.at);
  return cand.find((c) => c.text.trim())?.text.trim() ?? null;
}

/** 카드들에서 마지막으로 소식이 온 때 */
const lastOf = (cards: Task[], at: number) => Math.max(at, ...cards.map((t) => Math.max(t.updatedAt, t.progress?.at ?? 0)));

/** 실패한 카드가 이 시간보다 오래되었으면 나를 기다려요에 두지 않고 끝남으로 보낸다 */
export const OLD_FAIL_MS = 3 * 24 * 60 * 60_000;

/** 나를 기다리는 일: 답해야 하는 질문 > 적용할 결과 > 실패한 결과(최근 것만). 없으면 null */
export function waitingOf(cards: Task[], block: Block | null, now = Date.now()): Waiting | null {
  if (block?.ask) return { kind: "answer", task: block.task, line: block.reason ? `답해 주세요: ${block.reason}` : "총괄이 물어보는 게 있어요. 답해 주세요" };
  const review = cards.filter((t) => t.stage === "review").sort((a, b) => b.updatedAt - a.updatedAt)[0];
  if (review) return { kind: "apply", task: review, line: "결과를 보고 적용할지 정해 주세요" };
  if (block?.task.stage === "failed" && now - block.task.updatedAt <= OLD_FAIL_MS) return { kind: "result", task: block.task, line: "실패했어요. 결과를 보고 다시 시킬지 정해 주세요" };
  return null;
}

/** 진행 중인데 STALE_MS 동안 소식이 없는 일 */
export function isStale(r: Request, now = Date.now()): boolean {
  return r.status === "run" && !r.waiting && r.cards.length > 0 && now - r.lastAt > STALE_MS;
}

/** 팀장이 작업자에게 나눠 준 카드면 팀장 자기 카드 */
const parentOf = (t: Task, agents: Who[]) => {
  const by = agents.find((a) => a.id === t.requestedBy);
  return by && by.role !== "lead" ? by.taskId : null;
};

export function requests(chat: ChatMsg[], tasks: Task[], agents: Who[]): Request[] {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const now = Date.now();
  const climb = (t: Task, follow: boolean): Task => {
    let cur = t;
    for (let i = 0; i < 20; i++) {
      const up = byId.get((follow ? cur.followOf : null) ?? parentOf(cur, agents) ?? "");
      if (!up || up === t) return cur;
      cur = up;
    }
    return cur;
  };
  // 나눠 받은 일은 그 일을 나눠 준 카드의 요청에 붙는다 (이어서 한 일은 새 요청이라 따로)
  const ownerOf = (t: Task) => climb(t, false);

  // 채팅의 작업 카드와 같은 묶음: 요청마다 그 요청에서 처음 나온 (그 뒤에 만든) 카드들
  const { at: groupAt } = workGroups(chat, newCardTest(tasks));
  const claimed = new Map<string, number>(); // 맨 위 카드 id → 요청(내 메시지 id)
  let me: ChatMsg | null = null;
  for (const m of chat) {
    if (m.kind === "me") me = m;
    const g = groupAt.get(m.id);
    if (!g || !me) continue;
    for (const id of g.cards) {
      const t = byId.get(id);
      if (t && !claimed.has(ownerOf(t).id)) claimed.set(ownerOf(t).id, me.id);
    }
  }
  const cardsBy = new Map<number, Task[]>();
  const rest: Task[] = [];
  for (const t of tasks) {
    const r = claimed.get(ownerOf(t).id);
    if (r === undefined) rest.push(t);
    else cardsBy.set(r, [...(cardsBy.get(r) ?? []), t]);
  }

  const make = (key: string, said: string, at: number, list: Task[], old: boolean): Request => {
    const cards = [...list].sort((a, b) => a.createdAt - b.createdAt);
    const block = blockOf(cards, chat, agents);
    const waiting = waitingOf(cards, block, now);
    let status = statusOf(cards, agents);
    // 오래 묵은 실패(아무것도 돌고 있지 않은)는 확인 필요가 아니라 끝남으로
    if (status === "need" && !waiting && block?.task.stage === "failed" && !cards.some(open) && now - block.task.updatedAt > OLD_FAIL_MS) status = "done";
    return {
      key,
      title: cards[0]?.title ?? said,
      said,
      at,
      cards,
      status,
      summary: summaryOf(cards, chat),
      old,
      block,
      waiting,
      lastAt: lastOf(cards, at),
    };
  };
  const out: Request[] = [];
  for (const m of chat) {
    const list = m.kind === "me" ? cardsBy.get(m.id) : undefined;
    if (list?.length) out.push(make(`r:${m.id}`, m.text, m.at, list, false));
  }
  // 방금 시킨 말: 아직 카드는 없지만 총괄이 붙잡고 있으면 진행 중으로 먼저 보인다
  const last = [...chat].reverse().find((m) => m.kind === "me");
  if (last && !cardsBy.has(last.id) && agents.some((a) => a.role === "lead" && a.status === "work")) {
    out.push({ ...make(`r:${last.id}`, last.text, last.at, [], false), status: "run", block: null, waiting: null });
  }
  for (const f of features(rest, (t) => climb(t, true))) {
    out.push(make(`f:${f.key}`, f.title, Math.min(...f.cards.map((t) => t.createdAt)), f.cards, true));
  }
  return out.sort((a, b) => b.at - a.at);
}

/** 카드들 중 막힌(또는 실패한) 가장 새 카드와, 왜 그런지 */
export function blockOf(cards: Task[], chat: ChatMsg[], agents: Who[]): Block | null {
  const bad = cards.filter((t) => t.stage === "failed" || stateOf(t, agents).problem);
  if (!bad.length) return null;
  const t = [...bad].sort((a, b) => b.updatedAt - a.updatedAt)[0];
  const who = agents.find((a) => a.id === t.assignee) ?? agents.find((a) => a.role !== "lead" && a.taskId === t.id) ?? null;
  const asks = chat.filter((m) => m.kind === "escalation" && m.escalation && m.escalation.answer == null && (m.escalation.taskId === t.id || (!m.escalation.taskId && m.escalation.agentId === who?.id)));
  const ask = asks[asks.length - 1] ?? null;
  const report = chat.filter((m) => m.kind === "report" && (m.batch?.length ? m.batch : m.taskIds).includes(t.id)).pop();
  const raw = ask?.text ?? who?.stuck ?? t.summary ?? report?.text ?? who?.lastNote ?? null;
  const reason = raw ? raw.replace(/\*\*|__|`/g, "").replace(/\s+/g, " ").trim() || null : null;
  // 다시 시작은 멈춘 팀원만 (사용량 한도 대기는 기다리는 일이라 제외)
  const stuck = !ask && who && (who.status === "block" || !!who.stuck) && !who.limitWait ? who.id : null;
  return { task: t, reason, ask: !!ask, stuckId: stuck };
}

/** 나를 기다려요 / 진행 중 / 끝남으로 나눈다. 진행 중은 막힌(멈춘) 일이 맨 위, 셋 다 최신이 위 */
export function split(list: Request[]): { waiting: Request[]; live: Request[]; done: Request[] } {
  const waiting = list.filter((r) => r.waiting).sort((a, b) => b.at - a.at);
  const live = list.filter((r) => !r.waiting && r.status !== "done");
  const done = list.filter((r) => !r.waiting && r.status === "done");
  live.sort((a, b) => (a.status === "need" ? 0 : 1) - (b.status === "need" ? 0 : 1) || b.at - a.at);
  done.sort((a, b) => b.at - a.at);
  return { waiting, live, done };
}

/** 실제 날짜: "오늘 17:29" · "어제 09:10" · "12/9" (다른 해면 "2025/12/9") */
export function whenLabel(ms: number, now = Date.now()): string {
  const d = new Date(ms);
  const hm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  const y = new Date(now);
  y.setDate(y.getDate() - 1);
  if (dayKey(ms) === dayKey(now)) return `오늘 ${hm}`;
  if (dayKey(ms) === dayKey(y.getTime())) return `어제 ${hm}`;
  const md = `${d.getMonth() + 1}/${d.getDate()}`;
  return d.getFullYear() === new Date(now).getFullYear() ? md : `${d.getFullYear()}/${md}`;
}

// ── 날짜 구분선 ─────────────────────────────────────────

const dayKey = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
};

/** "오늘" · "어제" · "12월 3일" · (다른 해) "2025년 12월 3일" */
export function dayLabel(ms: number, now = Date.now()): string {
  const y = new Date(now);
  y.setDate(y.getDate() - 1);
  if (dayKey(ms) === dayKey(now)) return "오늘";
  if (dayKey(ms) === dayKey(y.getTime())) return "어제";
  const d = new Date(ms);
  const md = `${d.getMonth() + 1}월 ${d.getDate()}일`;
  return d.getFullYear() === new Date(now).getFullYear() ? md : `${d.getFullYear()}년 ${md}`;
}

/** 최신순 요청들을 날짜 묶음으로 (순서 유지) */
export function byDay(list: Request[], now = Date.now()): { key: string; label: string; items: Request[] }[] {
  const days: { key: string; label: string; items: Request[] }[] = [];
  for (const r of list) {
    const key = dayKey(r.at);
    if (days[days.length - 1]?.key !== key) days.push({ key, label: dayLabel(r.at, now), items: [] });
    days[days.length - 1].items.push(r);
  }
  return days;
}
