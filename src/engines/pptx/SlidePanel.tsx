// The right column when no element is picked: the slide's own look — background color and the
// transition played when the slide show arrives at it — for this slide or every slide.
import { useState, type ReactNode } from "react";
import type { Deck } from "./model";
import {
  ownBackground,
  setBackground,
  setTransition,
  TRANSITION_LABEL,
  type Transition,
  type TransitionDir,
  type TransitionKind,
  type TransitionSpeed,
} from "./slideStyle";

interface Props {
  deck: Deck;
  cur: number;
  onChange(): void;
}

const KINDS: TransitionKind[] = ["none", "fade", "push", "wipe", "cut"];
const DIRS: [TransitionDir, string, string][] = [
  ["l", "←", "왼쪽으로 (오른쪽에서 들어와요)"],
  ["r", "→", "오른쪽으로 (왼쪽에서 들어와요)"],
  ["u", "↑", "위로 (아래에서 들어와요)"],
  ["d", "↓", "아래로 (위에서 들어와요)"],
];
const SPEEDS: [TransitionSpeed, string][] = [
  ["fast", "빠르게"],
  ["med", "보통"],
  ["slow", "느리게"],
];
const SWATCHES = ["#FFFFFF", "#F5F1EA", "#1F2A44", "#2B2520", "#E8F0FE", "#FFF4D6"];

export function SlidePanel({ deck, cur, onChange }: Props) {
  const [msg, setMsg] = useState("");
  const slide = deck.slides()[cur];
  if (!slide) return null;
  const own = ownBackground(deck, cur);
  const tr: Transition = slide.transition ?? { kind: "none", dir: "l", speed: "med", ms: 750 };

  const run = (fn: () => void, done?: string) => {
    try {
      fn();
      setMsg(done ?? "");
      onChange();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "바꾸지 못했어요");
    }
  };
  const setTr = (next: Partial<Transition>, where: number | "all" = cur) =>
    run(() => setTransition(deck, where, { ...tr, ...next }), where === "all" ? "모든 슬라이드에 전환 효과를 넣었어요" : "");
  const shownColor = /^#[0-9a-f]{6}$/i.test(slide.background) ? slide.background.toLowerCase() : "#ffffff";

  return (
    <div className="flex flex-col gap-4 p-3 text-[12px] text-[var(--text)]" data-slide-panel>
      <header className="flex flex-col gap-0.5">
        <h3 className="font-semibold">슬라이드 {cur + 1}</h3>
        <p className="text-[11px] text-[var(--done)]">요소를 고르면 위치·크기·색·글자를 바꿀 수 있어요.</p>
      </header>

      <Group title="배경색">
        <div className="flex items-center gap-2">
          <input
            type="color"
            aria-label="배경색"
            value={shownColor}
            onChange={(e) => run(() => setBackground(deck, cur, e.target.value))}
            className="size-7 cursor-pointer rounded border border-[var(--line)]"
          />
          <span className="flex-1 truncate font-mono text-[11px] opacity-70">{own ? own : "기본 (레이아웃)"}</span>
          <button
            type="button"
            disabled={!own}
            title="이 슬라이드의 배경색을 빼고 레이아웃 배경으로 돌려요"
            className="rounded-md bg-[var(--chip)] px-2 py-1 hover:opacity-80 disabled:opacity-40"
            onClick={() => run(() => setBackground(deck, cur, null))}
          >
            기본으로
          </button>
        </div>
        <div className="flex gap-1">
          {SWATCHES.map((c) => (
            <button
              key={c}
              type="button"
              aria-label={`배경색 ${c}`}
              title={c}
              onClick={() => run(() => setBackground(deck, cur, c))}
              className={`size-6 rounded border ${own === c ? "border-[var(--navy)] ring-2 ring-[var(--navy)]/30" : "border-[var(--line)]"}`}
              style={{ background: c }}
            />
          ))}
        </div>
        <button
          type="button"
          className="rounded-md bg-[var(--chip)] px-2 py-1 text-left hover:opacity-80"
          title="지금 배경을 모든 슬라이드에 똑같이 넣어요"
          onClick={() => run(() => setBackground(deck, "all", own), own ? "모든 슬라이드에 배경색을 넣었어요" : "모든 슬라이드를 기본 배경으로 돌렸어요")}
        >
          모든 슬라이드에 적용
        </button>
      </Group>

      <Group title="화면 전환 (발표할 때 이 장이 나타나는 모습)">
        <div className="grid grid-cols-3 gap-1">
          {KINDS.map((k) => (
            <Choice key={k} on={tr.kind === k} label={TRANSITION_LABEL[k]} onClick={() => setTr({ kind: k })} />
          ))}
        </div>
        {tr.kind === "other" && <p className="text-[11px] text-[var(--done)]">다른 효과가 들어 있어요 (발표 때는 사라지기로 보여요).</p>}
        {(tr.kind === "push" || tr.kind === "wipe") && (
          <div className="flex items-center gap-1">
            <span className="w-10 shrink-0 opacity-70">방향</span>
            {DIRS.map(([d, arrow, title]) => (
              <Choice key={d} on={tr.dir === d} label={arrow} title={title} onClick={() => setTr({ dir: d })} />
            ))}
          </div>
        )}
        {tr.kind !== "none" && tr.kind !== "cut" && tr.kind !== "other" && (
          <div className="flex items-center gap-1">
            <span className="w-10 shrink-0 opacity-70">속도</span>
            {SPEEDS.map(([s, label]) => (
              <Choice key={s} on={tr.speed === s} label={label} onClick={() => setTr({ speed: s })} />
            ))}
          </div>
        )}
        <button
          type="button"
          className="rounded-md bg-[var(--chip)] px-2 py-1 text-left hover:opacity-80 disabled:opacity-40"
          disabled={tr.kind === "other"}
          title="이 전환 효과를 모든 슬라이드에 똑같이 넣어요"
          onClick={() => setTr({}, "all")}
        >
          모든 슬라이드에 적용
        </button>
      </Group>

      <p className="text-[11px] text-[var(--done)]">
        크기 {Math.round((slide.width / 12700) * 10) / 10} × {Math.round((slide.height / 12700) * 10) / 10} pt
      </p>
      {msg && <p className="text-[11px] text-[var(--done)]">{msg}</p>}
    </div>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h4 className="text-[11px] font-semibold opacity-60">{title}</h4>
      {children}
    </section>
  );
}

function Choice({ on, label, title, onClick }: { on: boolean; label: string; title?: string; onClick(): void }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      title={title ?? label}
      onClick={onClick}
      className={`h-7 flex-1 rounded-md px-1.5 text-[12px] ${on ? "bg-[var(--navy)] text-[var(--me-fg)]" : "bg-[var(--chip)] hover:opacity-80"}`}
    >
      {label}
    </button>
  );
}
