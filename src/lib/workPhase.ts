// Where one card of a work card stands, in the words the user sees:
// 맡김 → 작업 중 → 확인 중 (총괄이 검사) → ✓ 적용됨. "ask" is the only one with buttons: the user decides.
// Pure, so it can be tested without React.

export interface PhaseTask {
  id: string;
  stage: string;
  check?: "passed" | "failed" | null;
  applied?: string | null;
  undone?: boolean;
  progress?: { percent: number } | null;
  followOf: string | null;
}

export type Phase =
  | { kind: "given"; label: string }
  | { kind: "work"; label: string; percent: number | null }
  | { kind: "check"; label: string }
  | { kind: "ask"; label: string; /** the main button's words */ action: string }
  | { kind: "redo"; label: string }
  | { kind: "applied"; label: string }
  | { kind: "undone"; label: string }
  | { kind: "fail"; label: string };

export interface PhaseCtx {
  /** the 총괄 applies finished work itself (설정 › 끝난 일 자동으로 적용하기) */
  auto: boolean;
  /** the 총괄 has answered this card's report */
  answered: boolean;
  /** the 총괄 is busy right now (its answer may still come) */
  leadBusy: boolean;
  /** an unfinished follow-up of this card, if it is being done again there */
  redo?: { id: string } | null;
}

export function phaseOf(t: PhaseTask, c: PhaseCtx): Phase {
  if (t.undone) return { kind: "undone", label: "↩ 되돌림" };
  if (c.redo) return { kind: "redo", label: `다시 하는 중 (${c.redo.id})` };
  switch (t.stage) {
    case "done":
      return { kind: "applied", label: "✓ 적용됨" };
    case "failed":
      return { kind: "fail", label: "실패" };
    case "running":
      return { kind: "work", label: "작업 중", percent: t.progress ? Math.max(0, Math.min(100, Math.round(t.progress.percent))) : null };
    case "review":
      // without 자동 적용 the user always decides; with it, only when the 총괄 couldn't (check failed,
      // or it answered the report and left the card waiting — a clash or a question)
      if (!c.auto) return { kind: "ask", label: t.check === "failed" ? "검사 실패" : "적용 기다림", action: t.check === "failed" ? "그래도 적용" : "적용하기" };
      if (t.check === "failed") return { kind: "ask", label: "검사 실패", action: "그래도 적용" };
      if (c.answered && !c.leadBusy) return { kind: "ask", label: "확인이 필요해요", action: "적용하기" };
      return { kind: "check", label: "확인 중" };
    default:
      return { kind: "given", label: "맡김" };
  }
}

/**
 * A report's words for a card's summary, in plain words: at most `max` lines, with the technical
 * bits left out (branch names, commit numbers, "tsc·test 통과" and the like).
 */
export function plainLines(text: string | null | undefined, max: number): string[] {
  const technical = /브랜치|커밋|commit|branch|\b[0-9a-f]{7,40}\b|\btsc\b|cargo|npm test|pnpm|vite build|prism\/|(tsc|test|테스트|빌드|build)[^\n]*통과/i;
  return (text ?? "")
    .replace(/ — (브랜치 |확인 후 complete_task)[\s\S]*$/, "")
    .split("\n")
    .map((l) => l.replace(/^\s*(#{1,6}|>|[-*+]|\d+\.)\s+/, "").replace(/\*\*|__|`/g, "").trim())
    .filter((l) => l && !/^[-|:=*]+$/.test(l) && !technical.test(l))
    .slice(0, max);
}

/** How far a card is, 0–1, for the card's bar. */
export function weightOf(p: Phase): number {
  switch (p.kind) {
    case "applied":
    case "undone":
    case "fail":
      return 1;
    case "check":
    case "ask":
      return 0.9;
    case "work":
      return 0.15 + 0.7 * ((p.percent ?? 30) / 100);
    case "redo":
      return 0.5;
    default:
      return 0;
  }
}

/** The card's one-line heading. `folded`: every card is applied, so the whole card shrinks to this line. */
export function headline(phases: Phase[]): { text: string; folded: boolean; tone: "done" | "ask" | "fail" | "run" } {
  const n = phases.length;
  const applied = phases.filter((p) => p.kind === "applied").length;
  if (applied === n) return { text: n === 1 ? "적용됐어요" : `${n}개 모두 적용됐어요`, folded: true, tone: "done" };
  const fail = phases.filter((p) => p.kind === "fail").length;
  const ask = phases.filter((p) => p.kind === "ask").length;
  if (ask) return { text: `확인이 필요해요 · ${applied}/${n} 적용`, folded: false, tone: "ask" };
  if (phases.every((p) => p.kind === "fail" || p.kind === "applied" || p.kind === "undone")) {
    const undone = phases.filter((p) => p.kind === "undone").length;
    const parts = [applied && `${applied}개 적용`, fail && `${fail}개 실패`, undone && `${undone}개 되돌림`].filter(Boolean);
    return { text: parts.join(" · "), folded: false, tone: fail ? "fail" : "done" };
  }
  if (phases.some((p) => p.kind === "check")) return { text: `확인 중 · ${applied}/${n} 적용`, folded: false, tone: fail ? "fail" : "run" };
  if (phases.every((p) => p.kind === "given")) return { text: `맡겼어요 · ${n}개`, folded: false, tone: "run" };
  return { text: `작업 중 · ${applied}/${n} 적용`, folded: false, tone: fail ? "fail" : "run" };
}
