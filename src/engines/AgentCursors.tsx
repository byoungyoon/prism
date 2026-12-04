// Member cursors over the engine canvas (docs/plans/pptx-canvas.md 3절). Each member that is calling an
// engine tool shows as a little arrow with a name tag in its color. On a call's start the arrow glides to
// the target's top-left corner, and the target gets a same-colored outline. The outline clears 1.5 s after
// the call ends; the cursor stays. Ninety seconds after the last event the cursor fades out.
// The layer never takes a click (pointer-events: none) and follows 동작 줄이기 (no glide when reduced).
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { api, type EngineCall, type EngineCursorEvent } from "../lib/api";
import { useApp } from "../store";
import { colorOf, useReducedMotion } from "../components/critters";
import { deckSlide, describeCall, type Box, type Spot } from "./locate";

export interface AgentCursorsProps {
  projectId: string;
  /** where a call lands on screen, in CSS px of this layer (the canvas gives it); null: nothing to point at */
  resolve: (call: EngineCall) => Box | null;
  /** bumps when the canvas zooms or pans: positions are worked out again */
  version?: number;
  /** a member started a call on a slide (deckcraft): its name and the slide (0-based) */
  onTouch?: (name: string, slide: number) => void;
}

/** the outline stays this long after a call ends */
const HIGHLIGHT_END_MS = 1500;
/** a cursor fades this long after the member's last event */
const FADE_MS = 90_000;
/** and is removed once the fade has finished */
const GONE_MS = FADE_MS + 1000;

interface Card {
  agentId: string;
  name: string;
  call: EngineCall;
  /** cursor tip position; null until the call first lands somewhere */
  pos: Spot | null;
  /** the target's box (kept after the call so the outline can fade out) */
  target: Box | null;
  /** outline on */
  active: boolean;
  /** the bubble line: what it's doing now */
  text: string;
  /** local clock of the last event (not the engine's clock) */
  lastAt: number;
}

/** the tip sits a little up-left of the target's corner */
const anchor = (b: Box): Spot => ({ x: b.x - 6, y: b.y - 6 });

// Demo events (__demoCursorEvent) go through the same handler as the real `engine://cursor` events.
const sinks = new Set<(e: EngineCursorEvent) => void>();

/** Test and screenshot helper: feeds a fake cursor event through the same path as a real one. */
export function __demoCursorEvent(e: EngineCursorEvent) {
  for (const f of sinks) f(e);
}
if (import.meta.env.DEV) (window as unknown as { __demoCursorEvent?: typeof __demoCursorEvent }).__demoCursorEvent = __demoCursorEvent;

export function AgentCursors({ projectId, resolve, version = 0, onTouch }: AgentCursorsProps) {
  const reduce = useReducedMotion();
  const agents = useApp((s) => s.teams[projectId]?.agents);
  const [cards, setCards] = useState<Record<string, Card>>({});
  const [now, setNow] = useState(() => Date.now());

  // the latest resolve, without re-subscribing every time the canvas hands over a new function
  const resolveRef = useRef(resolve);
  useEffect(() => {
    resolveRef.current = resolve;
  });

  const timers = useRef(new Map<string, number>());

  const onTouchRef = useRef(onTouch);
  useEffect(() => {
    onTouchRef.current = onTouch;
  });

  const onEvent = useCallback(
    (e: EngineCursorEvent) => {
      if (e.projectId !== projectId) return;
      const id = e.agentId;
      const box = resolveRef.current(e.call);
      if (e.phase === "start") {
        const slide = deckSlide([e.call]);
        if (slide != null) onTouchRef.current?.(e.name, slide);
      }
      const prevTimer = timers.current.get(id);
      if (prevTimer != null) {
        window.clearTimeout(prevTimer);
        timers.current.delete(id);
      }
      if (e.phase === "end") {
        timers.current.set(
          id,
          window.setTimeout(() => {
            timers.current.delete(id);
            setCards((p) => (p[id] ? { ...p, [id]: { ...p[id], active: false } } : p));
          }, HIGHLIGHT_END_MS),
        );
      }
      const lastAt = Date.now();
      setCards((prev) => {
        const old = prev[id];
        const pos = box ? anchor(box) : (old?.pos ?? null);
        const card: Card = {
          agentId: id,
          name: e.name,
          call: e.call,
          pos,
          target: box ?? old?.target ?? null,
          active: !!box,
          text: e.phase === "start" ? describeCall(e.call) : (old?.text ?? ""),
          lastAt,
        };
        return { ...prev, [id]: card };
      });
      setNow(lastAt);
    },
    [projectId],
  );

  // live events from the backend, plus the demo helper
  useEffect(() => {
    sinks.add(onEvent);
    let un: (() => void) | undefined;
    let dead = false;
    api
      .onEngineCursor(onEvent)
      .then((f) => {
        if (dead) f();
        else un = f;
      })
      .catch(() => {});
    return () => {
      dead = true;
      sinks.delete(onEvent);
      un?.();
    };
  }, [onEvent]);

  // the canvas moved or zoomed: work out where the cards' targets are now
  useEffect(() => {
    setCards((prev) => {
      let changed = false;
      const next: Record<string, Card> = {};
      for (const [id, c] of Object.entries(prev)) {
        const box = resolveRef.current(c.call);
        if (box) {
          changed = true;
          next[id] = { ...c, pos: anchor(box), target: box };
        } else next[id] = c;
      }
      return changed ? next : prev;
    });
  }, [version, projectId]);

  // timers: the fade clock, and dropping cards that have faded out
  useEffect(() => {
    const tick = window.setInterval(() => {
      const t = Date.now();
      setNow(t);
      setCards((prev) => {
        const keep = Object.values(prev).filter((c) => t - c.lastAt < GONE_MS);
        if (keep.length === Object.keys(prev).length) return prev;
        return Object.fromEntries(keep.map((c) => [c.agentId, c]));
      });
    }, 1000);
    const pending = timers.current;
    return () => {
      window.clearInterval(tick);
      for (const h of pending.values()) window.clearTimeout(h);
      pending.clear();
    };
  }, []);

  const roleOf = (id: string) => agents?.find((a) => a.id === id)?.role ?? "worker";

  return (
    <div aria-hidden style={{ position: "absolute", inset: 0, pointerEvents: "none", overflow: "hidden", zIndex: 5 }}>
      {Object.values(cards).map((c) => {
        const faded = now - c.lastAt >= FADE_MS;
        const [fill, shade] = colorOf(c.name, roleOf(c.agentId));
        const moveT = reduce ? "none" : "transform 450ms cubic-bezier(0.3, 0.7, 0.4, 1)";
        const fadeT = "opacity 600ms ease-out";
        const t = c.target;
        return (
          <Fragment key={c.agentId}>
            {c.active && t && (
              <div
                style={{
                  position: "absolute",
                  left: t.x,
                  top: t.y,
                  width: t.w,
                  height: t.h,
                  boxSizing: "border-box",
                  border: `2px solid ${shade}`,
                  borderRadius: 4,
                  background: `${fill}33`,
                  opacity: faded ? 0 : 1,
                  transition: reduce ? "none" : `left 450ms, top 450ms, width 450ms, height 450ms, ${fadeT}`,
                }}
              />
            )}
            {c.pos && (
              <div
                style={{
                  position: "absolute",
                  left: 0,
                  top: 0,
                  transform: `translate(${c.pos.x}px, ${c.pos.y}px)`,
                  opacity: faded ? 0 : 1,
                  transition: reduce ? fadeT : `${moveT}, ${fadeT}`,
                  willChange: "transform",
                }}
              >
                <svg width={18} height={22} viewBox="0 0 18 22" style={{ display: "block", filter: "drop-shadow(0 1px 1px rgba(0,0,0,0.25))" }}>
                  <path d="M1 1 L1 17 L5 13 L8 20 L11 19 L8 12 L14 12 Z" fill={fill} stroke={shade} strokeWidth={1.5} strokeLinejoin="round" />
                </svg>
                <div style={{ position: "absolute", left: 14, top: 16, display: "flex", alignItems: "center", gap: 4, whiteSpace: "nowrap" }}>
                  <span
                    style={{
                      background: fill,
                      color: "#3a2a1c",
                      border: `1px solid ${shade}`,
                      borderRadius: 999,
                      padding: "1px 7px",
                      fontSize: 11,
                      fontWeight: 600,
                      lineHeight: "16px",
                    }}
                  >
                    {c.name}
                  </span>
                  {c.active && c.text && (
                    <span
                      style={{
                        background: "#fffdf8",
                        color: "#3a2a1c",
                        border: `1px solid ${shade}`,
                        borderRadius: 6,
                        padding: "1px 6px",
                        fontSize: 11,
                        lineHeight: "16px",
                      }}
                    >
                      {c.text}
                    </span>
                  )}
                </div>
              </div>
            )}
          </Fragment>
        );
      })}
    </div>
  );
}
