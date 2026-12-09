// 작업 보드의 흐름: 카드마다 "지금 누가 기다리는지"(나 / 총괄 / 팀원)와, 다른 카드로 이어서 다시 하게 돼
// 대체된 카드(그 보고는 새 카드 안에서 본다)를 가려내는 규칙. 순수 함수라 React 없이 테스트한다.
import type { Task } from "./api.ts";
import { phaseOf } from "./workPhase.ts";

/** Who the card waits on: the user (나), the 총괄, a 팀원, or nobody (applied, undone, or closed). */
export type Waiter = "me" | "lead" | "member" | "none";

/** A report left waiting this long with the 총괄 is shown as stale, with a 정리하기 way out. */
export const STALE_MS = 10 * 60_000;

/**
 * Cards a newer card took over ("이어서 다시 하기"): the newest follow-up carries the report now, so
 * the card it replaces is not listed on its own. A follow-up that failed does not take over.
 */
export function supersededIds(tasks: Task[]): Set<string> {
  const out = new Set<string>();
  for (const t of tasks) {
    if (t.stage === "failed") continue;
    let up = t.followOf;
    for (let i = 0; up && i < tasks.length; i++) {
      out.add(up);
      up = tasks.find((x) => x.id === up)?.followOf ?? null;
    }
  }
  return out;
}

/**
 * Who the card waits on right now. Uses the same words as the card view (phaseOf): a card with
 * buttons waits on the user; a card the 총괄 applies itself waits on the 총괄.
 */
export function waiterOf(t: Task, auto: boolean): Waiter {
  const p = phaseOf(t, { auto, answered: false, leadBusy: false, redo: null });
  switch (p.kind) {
    case "ask":
      return "me";
    case "check":
      return "lead";
    case "work":
    case "given":
    case "redo":
      return "member";
    default:
      return "none";
  }
}

/** A report that has waited on the 총괄 longer than STALE_MS. */
export const isStale = (t: Task, now: number) => now - t.updatedAt > STALE_MS;
