// How a chat reads like a messenger: card chips only where a card first comes up, the 총괄's
// one-mark acknowledgements ("✓", "—") left out, and the reports of one request folded into
// one work card per request. Pure functions over the chat, so they can be tested without React.

export interface FlowMsg {
  id: number;
  kind: string;
  text: string;
  taskIds: string[];
  batch?: string[];
  at?: number;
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
    if (m.kind === "notice") continue; // a finished-card line never brings chips up
    const fresh = m.taskIds.filter((id) => !seen.has(id));
    for (const id of m.taskIds) seen.add(id);
    if (m.kind !== "report" && fresh.length) out.set(m.id, fresh);
  }
  return out;
}

/** One request's work: the cards that went out from it, drawn as one card that changes in place. */
export interface WorkGroup {
  /** the request's cards, in the order they came up */
  cards: string[];
  /** each card's newest report message (the 총괄's reply to its report) */
  reports: Record<string, FlowMsg>;
  /** where the card is drawn: the message that first brought its cards up (usually the 총괄's 접수 line) */
  anchor: number;
  /** the newest report message folded in: its first line is the 총괄's closing word under the card */
  last?: FlowMsg;
}

/**
 * Gathers each request's cards into one work card. A request is my message and what follows until
 * my next one; its cards are the ones first mentioned there (`isNew` can turn away cards that are
 * older than the request, e.g. when the chat's start was cut off). Every report message about those
 * cards — single or a 보고 묶음 — is folded into that card instead of piling up in the chat.
 * Returns the groups, each by its anchor message, and the report messages they absorbed.
 */
export function workGroups(
  chat: FlowMsg[],
  isNew: (id: string, requestAt: number | null, m: FlowMsg) => boolean = () => true,
): { groups: WorkGroup[]; at: Map<number, WorkGroup>; absorbed: Map<number, WorkGroup> } {
  const groupOf = new Map<string, WorkGroup>();
  const byRound = new Map<number, WorkGroup>();
  const seen = new Set<string>();
  const groups: WorkGroup[] = [];
  const at = new Map<number, WorkGroup>();
  const absorbed = new Map<number, WorkGroup>();
  let round = 0;
  let roundAt: number | null = null;
  for (const m of chat) {
    if (m.kind === "notice") continue; // the finished-card lines stay out of the work cards
    if (m.kind === "me") {
      round = m.id;
      roundAt = m.at ?? null;
      continue;
    }
    for (const id of m.taskIds) {
      if (seen.has(id)) continue;
      seen.add(id);
      if (!isNew(id, roundAt, m)) continue;
      let g = byRound.get(round);
      if (!g) {
        g = { cards: [], reports: {}, anchor: m.id };
        byRound.set(round, g);
        groups.push(g);
        at.set(m.id, g);
      }
      g.cards.push(id);
      groupOf.set(id, g);
    }
    if (m.kind !== "report") continue;
    const ids = (m.batch?.length ?? 0) > 1 ? m.batch! : m.taskIds.slice(0, 1);
    const g = ids.map((id) => groupOf.get(id)).find((x) => !!x);
    if (!g) continue;
    for (const id of ids) if (groupOf.get(id) === g) g.reports[id] = m;
    g.last = m;
    absorbed.set(m.id, g);
  }
  return { groups, at, absorbed };
}

/**
 * Whether a message is drawn in the chat view `view`. A 'report' entry is the 총괄's answer (tagged with
 * its cards), so it belongs in the chat flow too: it is only kept out of the chat when its cards'
 * work card already holds it (`folded`) — then the work card shows it, and only in the report view.
 */
export function drawnIn(view: "all" | "chat" | "report", kind: string, work: boolean, folded: boolean): boolean {
  if (!work && folded) return view === "chat";
  if (view === "all" || view === "chat" || work) return true;
  return kind === "report";
}
