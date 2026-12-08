// Which cards belong to the request they first come up in. A card made well before the request
// (the chat's start was cut off, or the 총괄 brought up an old card) is not that request's work.

/** how much earlier than the request a card may be made and still count (clocks, a slow first reply) */
const SLACK = 5_000;
/** with no request on record before it: how long before the message the card may be made */
const NO_REQUEST = 30 * 60_000;

export function newCardTest(tasks: { id: string; createdAt: number }[]) {
  const made = new Map(tasks.map((t) => [t.id, t.createdAt]));
  return (id: string, requestAt: number | null, m: { at?: number }) => {
    const at = made.get(id);
    if (at === undefined) return false; // a card id that isn't on the board (a typo, or cleared away)
    if (requestAt !== null) return at >= requestAt - SLACK;
    return m.at === undefined || at >= m.at - NO_REQUEST;
  };
}
