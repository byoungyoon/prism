// Listens for the AI's live deck copies (`deck-live://update`, see liveDeck.ts) for the deck this
// screen edits, reads each one and hands it over. Copies come fast while the AI works: one read runs
// at a time and only the newest waiting copy is read next (older ones are skipped).
import { useEffect, useRef } from "react";
import { api, type DeckLiveEvent } from "../lib/api";
import { fromBase64 } from "../engines/bytes";
import { acceptsLive } from "./liveDeck";

export function useLiveDeck(projectId: string | null, file: string, active: boolean, onLive: (bytes: Uint8Array, ev: DeckLiveEvent) => void) {
  const cb = useRef(onLive);
  cb.current = onLive;
  useEffect(() => {
    if (!projectId || !active) return;
    let alive = true;
    let reading = false;
    let waiting: DeckLiveEvent | null = null;
    const read = async (ev: DeckLiveEvent) => {
      reading = true;
      try {
        const b64 = await api.deckLiveRead(ev.projectId, ev.agentId);
        if (alive) cb.current(fromBase64(b64), ev);
      } catch {
        // a copy that could not be read: the next one (or the AI's save) brings the change
      } finally {
        reading = false;
      }
      const next = waiting;
      waiting = null;
      if (alive && next) void read(next);
    };
    let un: (() => void) | undefined;
    void api
      .onDeckLive((ev) => {
        if (!alive || !acceptsLive(ev, projectId, file)) return;
        if (reading) waiting = ev;
        else void read(ev);
      })
      .then((u) => {
        if (alive) un = u;
        else u();
      })
      .catch(() => undefined);
    return () => {
      alive = false;
      un?.();
    };
  }, [projectId, file, active]);
}
