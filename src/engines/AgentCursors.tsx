// Member cursors over the engine canvas (docs/plans/pptx-canvas.md 3절). Each member that is calling an
// engine tool shows as a little arrow with a name tag in its color, moving like a person's mouse:
//  - it glides from where it was to the next target along a gentle curve (eases in and out, 0.4–0.8 s);
//  - on arrival it acts: a click ripple, a grab-and-drag for moves and resizes, or a blinking caret inside
//    the box for typing; the target gets a same-colored outline that clears 1.5 s after the call ends;
//  - with nothing to do it drifts a little off the target, lingers, then slowly dims and fades out.
// Each member has its own queue: events play in order, one after another. When they pile up the moves get
// quicker, and past a few the oldest are skipped. The layer never takes a click (pointer-events: none) and
// follows 동작 줄이기 (no glide, no drift, no ripples when reduced).
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { api, type EngineCall, type EngineCursorEvent } from "../lib/api";
import { useApp } from "../store";
import { colorOf, useReducedMotion } from "../components/critters";
import { deckSlide, describeCall, type Box, type Spot } from "./locate";

export interface AgentCursorsProps {
  projectId: string;
  /** where a call lands on screen, in CSS px of this layer (the canvas gives it); null: nothing to point at */
  resolve: (call: EngineCall, agentId: string) => Box | null;
  /** bumps when the canvas zooms or pans: positions are worked out again */
  version?: number;
  /** a member started a call on a slide (deckcraft): its name and the slide (0-based) */
  onTouch?: (name: string, slide: number) => void;
}

/** the outline stays this long after a call ends */
const HIGHLIGHT_END_MS = 1500;
/** idle this long: start drifting off the target */
const DRIFT_AFTER_MS = 1200;
/** idle this long: start dimming (down to DIM_OPACITY by DIM_FULL_MS) */
const DIM_AFTER_MS = 8000;
const DIM_FULL_MS = 25_000;
const DIM_OPACITY = 0.5;
/** a cursor fades out this long after the member's last event */
const FADE_MS = 90_000;
/** and is removed once the fade has finished */
const GONE_MS = FADE_MS + 2000;
/** more waiting events than this: the oldest are skipped */
const MAX_QUEUE = 4;

type Kind = "click" | "move" | "resize" | "type";

interface Step {
  call: EngineCall;
  phase: "start" | "end";
}

interface Ripple {
  id: number;
  x: number;
  y: number;
  small: boolean;
  at: number;
}

/** one member's cursor: a little state machine stepped every animation frame */
interface Runner {
  agentId: string;
  name: string;
  queue: Step[];
  /** what it's on now */
  call: EngineCall | null;
  kind: Kind;
  text: string;
  /** cursor tip; null until a call first lands somewhere */
  pos: Spot | null;
  target: Box | null;
  /** outline on until this time (Infinity while the call runs) */
  activeUntil: number;
  stage: "idle" | "move" | "act" | "drift";
  stageAt: number;
  /** the current glide */
  from: Spot;
  to: Spot;
  ctrl: Spot;
  dur: number;
  /** the action after arriving */
  actDur: number;
  /** where the action point sits for the target (the glide's end, before drifting) */
  home: Spot | null;
  /** offset of the outline while dragging */
  drag: { dx: number; dy: number; dw: number; dh: number };
  pressed: boolean;
  released: boolean;
  drifted: boolean;
  /** appearing for the first time: fades in while gliding */
  entering: boolean;
  idleAt: number;
  /** local clock of the last event (not the engine's clock) */
  lastAt: number;
  steps: number;
  ripples: Ripple[];
}

// Demo events (__demoCursorEvent) go through the same handler as the real `engine://cursor` events.
const sinks = new Set<(e: EngineCursorEvent) => void>();

/** Test and screenshot helper: feeds a fake cursor event through the same path as a real one. */
export function __demoCursorEvent(e: EngineCursorEvent) {
  for (const f of sinks) f(e);
}
if (import.meta.env.DEV) (window as unknown as { __demoCursorEvent?: typeof __demoCursorEvent }).__demoCursorEvent = __demoCursorEvent;

// ── what the call does ──────────────────────────────────────────────

type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec => (v && typeof v === "object" && !Array.isArray(v) ? (v as Rec) : {});

function nameAndArgs(call: EngineCall): { name: string; args: Rec } {
  const input = rec(call.input);
  if (call.tool === "run_command") return { name: String(input.command ?? ""), args: rec(input.params) };
  if (call.tool === "batch" && Array.isArray(input.commands)) {
    const first = input.commands.map(rec).find((c) => c.command);
    if (first) return { name: String(first.command), args: rec(first.params) };
  }
  return { name: call.tool, args: input };
}

const has = (args: Rec, keys: string[]) => keys.some((k) => args[k] != null);

export function kindOf(call: EngineCall): Kind {
  const { name, args } = nameAndArgs(call);
  const n = name.toLowerCase();
  if (/resize|scale/.test(n) || has(args, ["w", "h", "width", "height"])) return "resize";
  if (/move|nudge|drag|translate/.test(n) || has(args, ["x", "y", "left", "top", "dx", "dy"])) return "move";
  if (/text|type|font/.test(n) || has(args, ["text", "chars"])) return "type";
  return "click";
}

/** where the hand goes on a target for this kind of work */
function pointFor(kind: Kind, b: Box): Spot {
  switch (kind) {
    case "move":
      return { x: b.x + b.w / 2, y: b.y + b.h / 2 };
    case "resize":
      return { x: b.x + b.w, y: b.y + b.h };
    case "type":
      return { x: b.x + 10 + 4, y: b.y + b.h / 2 + 4 };
    default:
      return { x: b.x + Math.min(b.w * 0.25, 36), y: b.y + Math.min(b.h * 0.4, 22) };
  }
}

const caretOf = (b: Box) => {
  const h = Math.max(10, Math.min(b.h - 8, 22));
  return { x: b.x + 10, y: b.y + b.h / 2 - h / 2, h };
};

// ── motion ──────────────────────────────────────────────────────────

const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const bez = (a: Spot, c: Spot, b: Spot, t: number): Spot => {
  const u = 1 - t;
  return { x: u * u * a.x + 2 * u * t * c.x + t * t * b.x, y: u * u * a.y + 2 * u * t * c.y + t * t * b.y };
};

function glide(r: Runner, to: Spot, t: number, dur: number, stage: "move" | "drift") {
  const from = r.pos ?? to;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dist = Math.hypot(dx, dy) || 1;
  // a slight bow to one side, alternating, like a wrist swinging
  const bow = Math.min(dist * 0.18, 70) * (r.steps % 2 ? 1 : -1);
  r.from = from;
  r.to = to;
  r.ctrl = { x: (from.x + to.x) / 2 - (dy / dist) * bow, y: (from.y + to.y) / 2 + (dx / dist) * bow };
  r.dur = dur;
  r.stage = stage;
  r.stageAt = t;
}

const DRAG = 22;
const RIPPLE_MS = 520;
let rippleSeq = 0;

/** step one runner to time t; true while something is still moving */
function advance(r: Runner, t: number, resolve: (c: EngineCall, agentId: string) => Box | null, reduce: boolean): boolean {
  if (r.ripples.length) r.ripples = r.ripples.filter((p) => t - p.at < RIPPLE_MS + 80);
  for (let guard = 0; guard < 16; guard++) {
    if (r.stage === "move" || r.stage === "drift") {
      const k = r.dur <= 0 ? 1 : Math.min(1, (t - r.stageAt) / r.dur);
      r.pos = bez(r.from, r.ctrl, r.to, ease(k));
      if (k < 1) return true;
      r.pos = r.to;
      r.entering = false;
      if (r.stage === "drift") {
        r.stage = "idle";
        r.stageAt = t;
        continue;
      }
      // arrived: act
      r.stage = "act";
      r.stageAt = t;
      r.released = false;
      r.pressed = r.kind === "move" || r.kind === "resize";
      r.actDur = reduce ? 200 : r.kind === "click" ? 380 : r.kind === "type" ? 600 : 820;
      if (!reduce) r.ripples.push({ id: ++rippleSeq, x: r.to.x, y: r.to.y, small: r.kind !== "click", at: t });
      continue;
    }
    if (r.stage === "act") {
      const e = t - r.stageAt;
      const rush = r.queue.length > 0 ? 0.55 : 1;
      const dur = r.actDur * rush;
      if ((r.kind === "move" || r.kind === "resize") && r.home && !reduce) {
        // press (0–18%), drag out and back a little (18–80%), release
        const k = Math.max(0, Math.min(1, (e / dur - 0.18) / 0.62));
        const s = Math.sin(k * Math.PI) * 0.35 + ease(k) * 0.65;
        const dx = DRAG * s;
        const dy = DRAG * 0.55 * s;
        r.pos = { x: r.home.x + dx, y: r.home.y + dy };
        r.drag = r.kind === "move" ? { dx, dy, dw: 0, dh: 0 } : { dx: 0, dy: 0, dw: dx, dh: dy };
        if (e / dur >= 0.8 && !r.released) {
          r.released = true;
          r.pressed = false;
          r.ripples.push({ id: ++rippleSeq, x: r.pos.x, y: r.pos.y, small: true, at: t });
        }
      }
      if (e < dur) return true;
      if (r.kind === "move" || r.kind === "resize") {
        // the shape may have moved for real by now: settle on where it is
        const box = r.call ? resolve(r.call, r.agentId) : null;
        if (box) r.target = box;
        r.drag = { dx: 0, dy: 0, dw: 0, dh: 0 };
        r.pressed = false;
      }
      r.stage = "idle";
      r.stageAt = t;
      r.idleAt = t;
      r.drifted = false;
      continue;
    }
    // idle: take the next event, or drift a little
    const next = r.queue.shift();
    if (next) {
      if (next.phase === "end") {
        if (r.call && next.call.tool === r.call.tool) r.activeUntil = t + HIGHLIGHT_END_MS;
        continue;
      }
      const box = resolve(next.call, r.agentId);
      r.call = next.call;
      r.kind = kindOf(next.call);
      r.text = describeCall(next.call);
      r.activeUntil = Infinity;
      r.idleAt = t;
      if (!box) {
        r.target = null;
        continue;
      }
      r.target = box;
      const to = pointFor(r.kind, box);
      r.home = to;
      r.steps++;
      if (!r.pos) {
        r.entering = true;
        r.pos = { x: to.x - 34, y: to.y - 26 };
      }
      const dist = Math.hypot(to.x - r.pos.x, to.y - r.pos.y);
      let dur = Math.max(400, Math.min(800, 360 + dist * 0.7));
      if (r.queue.length >= 2) dur *= 0.6;
      glide(r, to, t, reduce ? 0 : dur, "move");
      continue;
    }
    if (!reduce && !r.drifted && r.pos && r.home && t - r.idleAt >= DRIFT_AFTER_MS) {
      r.drifted = true;
      r.steps++;
      glide(r, { x: r.home.x + 14, y: r.home.y + 16 }, t, 1600, "drift");
      continue;
    }
    // still waiting to drift, or ripples still playing
    return (!reduce && !r.drifted && !!r.home) || r.ripples.length > 0;
  }
  return true;
}

// ── the layer ───────────────────────────────────────────────────────

const KEYFRAMES = `
@keyframes agentcur-ripple { from { transform: translate(-50%, -50%) scale(0.2); opacity: 0.9 } to { transform: translate(-50%, -50%) scale(1); opacity: 0 } }
@keyframes agentcur-blink { 0%, 49% { opacity: 1 } 50%, 100% { opacity: 0 } }
`;

export function AgentCursors({ projectId, resolve, version = 0, onTouch }: AgentCursorsProps) {
  const reduce = useReducedMotion();
  const agents = useApp((s) => s.teams[projectId]?.agents);
  const runners = useRef(new Map<string, Runner>());
  const [, setFrame] = useState(0);
  const [now, setNow] = useState(() => Date.now());

  // the latest resolve and reduce, without re-subscribing every time the canvas hands over a new function
  const resolveRef = useRef(resolve);
  const reduceRef = useRef(reduce);
  useEffect(() => {
    resolveRef.current = resolve;
    reduceRef.current = reduce;
  });

  const raf = useRef<number | null>(null);
  /** when the canvas last zoomed or panned: boxes snap to it then instead of gliding behind the slide */
  const viewAt = useRef(0);
  const tick = useCallback(() => {
    raf.current = null;
    const t = performance.now();
    let busy = false;
    for (const r of runners.current.values()) if (advance(r, t, resolveRef.current, reduceRef.current)) busy = true;
    setFrame((f) => f + 1);
    if (busy) raf.current = requestAnimationFrame(tick);
  }, []);
  const wake = useCallback(() => {
    if (raf.current == null) raf.current = requestAnimationFrame(tick);
  }, [tick]);

  const onTouchRef = useRef(onTouch);
  useEffect(() => {
    onTouchRef.current = onTouch;
  });

  const onEvent = useCallback(
    (e: EngineCursorEvent) => {
      if (e.projectId !== projectId) return;
      if (e.phase === "start") {
        const slide = deckSlide([e.call]);
        if (slide != null) onTouchRef.current?.(e.name, slide);
      }
      let r = runners.current.get(e.agentId);
      if (!r) {
        const t = performance.now();
        r = {
          agentId: e.agentId,
          name: e.name,
          queue: [],
          call: null,
          kind: "click",
          text: "",
          pos: null,
          target: null,
          activeUntil: 0,
          stage: "idle",
          stageAt: t,
          from: { x: 0, y: 0 },
          to: { x: 0, y: 0 },
          ctrl: { x: 0, y: 0 },
          dur: 0,
          actDur: 0,
          home: null,
          drag: { dx: 0, dy: 0, dw: 0, dh: 0 },
          pressed: false,
          released: false,
          drifted: true,
          entering: false,
          idleAt: t,
          lastAt: Date.now(),
          steps: 0,
          ripples: [],
        };
        runners.current.set(e.agentId, r);
      }
      r.name = e.name;
      r.queue.push({ call: e.call, phase: e.phase });
      // too far behind: skip the oldest (an orphan end only clears an outline, so it's harmless)
      while (r.queue.length > MAX_QUEUE) r.queue.shift();
      r.lastAt = Date.now();
      setNow(r.lastAt);
      wake();
    },
    [projectId, wake],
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

  // the canvas moved or zoomed: put the cursors where their targets are now
  useEffect(() => {
    let changed = false;
    for (const r of runners.current.values()) {
      const box = r.call ? resolveRef.current(r.call, r.agentId) : null;
      if (!box) continue;
      changed = true;
      const home = pointFor(r.kind, box);
      const off = r.pos && r.home ? { x: r.pos.x - r.home.x, y: r.pos.y - r.home.y } : { x: 0, y: 0 };
      // a cursor on its way keeps its place on the slide: it moves with the view, then goes on
      if (r.home && (r.stage === "move" || r.stage === "drift")) {
        const d = { x: home.x - r.home.x, y: home.y - r.home.y };
        const by = (p: { x: number; y: number }) => ({ x: p.x + d.x, y: p.y + d.y });
        r.from = by(r.from);
        r.ctrl = by(r.ctrl);
        if (r.pos) r.pos = by(r.pos);
      }
      r.target = box;
      r.home = home;
      if (r.stage === "move") r.to = home;
      else if (r.stage === "drift") r.to = { x: home.x + 14, y: home.y + 16 };
      else r.pos = { x: home.x + off.x, y: home.y + off.y };
    }
    if (changed) {
      viewAt.current = performance.now();
      setFrame((f) => f + 1);
    }
  }, [version, projectId]);

  // the slow clock: dimming, fading, dropping cursors that have faded out
  useEffect(() => {
    const slow = window.setInterval(() => {
      const t = Date.now();
      for (const [id, r] of runners.current) if (t - r.lastAt >= GONE_MS && r.stage === "idle" && !r.queue.length) runners.current.delete(id);
      setNow(t);
    }, 1000);
    return () => {
      window.clearInterval(slow);
      if (raf.current != null) cancelAnimationFrame(raf.current);
      raf.current = null;
    };
  }, []);

  const roleOf = (id: string) => agents?.find((a) => a.id === id)?.role ?? "worker";
  const tNow = performance.now();
  const viewMoving = tNow - viewAt.current < 400;

  return (
    <div aria-hidden style={{ position: "absolute", inset: 0, pointerEvents: "none", overflow: "hidden", zIndex: 5 }}>
      <style>{KEYFRAMES}</style>
      {[...runners.current.values()].map((r) => {
        const [fill, shade] = colorOf(r.name, roleOf(r.agentId));
        const idle = now - r.lastAt;
        const busy = r.stage !== "idle" || r.queue.length > 0;
        const dim = busy || idle < DIM_AFTER_MS ? 1 : 1 - (1 - DIM_OPACITY) * Math.min(1, (idle - DIM_AFTER_MS) / (DIM_FULL_MS - DIM_AFTER_MS));
        const opacity = !busy && idle >= FADE_MS ? 0 : r.entering ? Math.min(1, (tNow - r.stageAt) / 250) : dim;
        const active = tNow < r.activeUntil && !!r.target;
        const arrived = r.stage === "act" || r.stage === "idle" || r.stage === "drift";
        const t = r.target;
        const box = t && { x: t.x + r.drag.dx, y: t.y + r.drag.dy, w: t.w + r.drag.dw, h: t.h + r.drag.dh };
        const caret = active && arrived && r.kind === "type" && t ? caretOf(t) : null;
        const fadeT = r.entering ? "none" : `opacity ${idle >= FADE_MS ? 1500 : 1000}ms linear`;
        return (
          <Fragment key={r.agentId}>
            {active && box && (
              <div
                style={{
                  position: "absolute",
                  left: box.x,
                  top: box.y,
                  width: box.w,
                  height: box.h,
                  boxSizing: "border-box",
                  border: `2px ${r.pressed ? "dashed" : "solid"} ${shade}`,
                  borderRadius: 4,
                  background: `${fill}33`,
                  opacity: opacity > 0 ? 1 : 0,
                  transition: reduce || viewMoving || r.stage === "act" ? "opacity 300ms" : "left 300ms, top 300ms, width 300ms, height 300ms, opacity 300ms",
                }}
              />
            )}
            {caret && (
              <div
                style={{
                  position: "absolute",
                  left: caret.x,
                  top: caret.y,
                  width: 2,
                  height: caret.h,
                  background: shade,
                  borderRadius: 1,
                  animation: reduce ? undefined : "agentcur-blink 1s infinite",
                }}
              />
            )}
            {r.ripples.map((p) => (
              <div
                key={p.id}
                style={{
                  position: "absolute",
                  left: p.x,
                  top: p.y,
                  width: p.small ? 22 : 34,
                  height: p.small ? 22 : 34,
                  borderRadius: "50%",
                  border: `2px solid ${shade}`,
                  background: `${fill}55`,
                  transform: "translate(-50%, -50%) scale(1)",
                  opacity: 0,
                  animation: `agentcur-ripple ${RIPPLE_MS}ms ease-out`,
                }}
              />
            ))}
            {r.pos && (
              <div
                style={{
                  position: "absolute",
                  left: 0,
                  top: 0,
                  transform: `translate(${r.pos.x - 1}px, ${r.pos.y - 1}px)`,
                  opacity,
                  transition: fadeT,
                  willChange: "transform",
                }}
              >
                <svg
                  width={18}
                  height={22}
                  viewBox="0 0 18 22"
                  style={{
                    display: "block",
                    transformOrigin: "1px 1px",
                    transform: r.pressed ? "scale(0.86)" : "none",
                    transition: "transform 120ms",
                    filter: `drop-shadow(0 ${r.pressed ? 0.5 : 1}px ${r.pressed ? 0.5 : 1.5}px rgba(0,0,0,0.3))`,
                  }}
                >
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
                    {r.name}
                  </span>
                  {active && r.text && (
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
                      {r.text}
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
