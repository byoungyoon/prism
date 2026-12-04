// How a chat reads like a messenger: card chips only where a card first comes up, the 총괄's
// one-mark acknowledgements ("✓", "—") left out, and the reports of one request gathered into
// one progress bundle. Pure functions over the chat, so they can be tested without React.

export interface FlowMsg {
  id: number;
  kind: string;
  text: string;
  taskIds: string[];
  batch?: string[];
}

/** A 총괄 line with nothing to read — "✓", "—", "…" — left after answering a permission ask. */
export function isBlip(m: FlowMsg): boolean {
  if (m.kind !== "lead") return false;
  const t = m.text.trim();
  return !/[\p{L}\p{N}]/u.test(t) || [...t].length <= 1;
}

/** For each message, the card ids it mentions for the first time in this chat (chips go there only). Reports never get chips. */
export function firstMentions(chat: FlowMsg[]): Map<number, string[]> {
  const seen = new Set<string>();
  const out = new Map<number, string[]>();
  for (const m of chat) {
    const fresh = m.taskIds.filter((id) => !seen.has(id));
    for (const id of m.taskIds) seen.add(id);
    if (m.kind !== "report" && fresh.length) out.set(m.id, fresh);
  }
  return out;
}

/** The reports of one request: every card that came up after the same "me" message. */
export interface Bundle {
  /** the request's cards, in the order they came up */
  cards: string[];
  /** each reported card's newest report message */
  reports: Record<string, FlowMsg>;
  /** where the bundle is drawn: the newest of its reports */
  at: number;
}

/**
 * Gathers single-card reports by request. A request is my message and what follows until my next
 * one; its cards are the ones first mentioned there. Reports that already came as one 보고 묶음
 * (batch) stay as they are. Returns the bundles and, per report message, the bundle it belongs to.
 */
export function bundleReports(chat: FlowMsg[]): { bundles: Bundle[]; of: Map<number, Bundle> } {
  const batched = new Set(chat.flatMap((m) => ((m.batch?.length ?? 0) > 1 ? m.batch! : [])));
  const roundOf = new Map<string, number>();
  const cardsOf = new Map<number, string[]>();
  let round = 0;
  for (const m of chat) {
    if (m.kind === "me") {
      round = m.id;
      continue;
    }
    for (const id of m.taskIds) {
      if (roundOf.has(id)) continue;
      roundOf.set(id, round);
      cardsOf.set(round, [...(cardsOf.get(round) ?? []), id]);
    }
  }
  const byRound = new Map<number, Bundle>();
  const of = new Map<number, Bundle>();
  for (const m of chat) {
    if (m.kind !== "report" || (m.batch?.length ?? 0) > 1) continue;
    const id = m.taskIds[0];
    if (!id || batched.has(id) || !roundOf.has(id)) continue;
    const r = roundOf.get(id)!;
    let b = byRound.get(r);
    if (!b) {
      b = { cards: (cardsOf.get(r) ?? []).filter((c) => !batched.has(c)), reports: {}, at: m.id };
      byRound.set(r, b);
    }
    b.reports[id] = m;
    b.at = m.id;
    of.set(m.id, b);
  }
  return { bundles: [...byRound.values()], of };
}
