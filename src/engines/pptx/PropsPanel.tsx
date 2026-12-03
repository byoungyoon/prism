// Right column: the selected elements' position, size, rotation, fill and text look. With several
// selected, a field shows the shared value (or "여러 값") and an edit applies to all of them.
import { useState, type ReactNode } from "react";
import { EMU_PT, EMU_PX, type Deck, type Para, type Shape } from "./model";

type Unit = "px" | "pt";

interface Props {
  deck: Deck;
  cur: number;
  sel: number[];
  onChange(): void;
}

const UNIT_EMU: Record<Unit, number> = { px: EMU_PX, pt: EMU_PT };
const round = (n: number) => Math.round(n * 10) / 10;

/** the value every shape shares, or null when they differ (or there are none) */
function shared<T>(list: T[], get: (t: T) => string | number | null | undefined): string | number | null {
  if (!list.length) return null;
  const first = get(list[0]);
  return list.every((t) => get(t) === first) ? first ?? null : null;
}

export function PropsPanel({ deck, cur, sel, onChange }: Props) {
  const [unit, setUnit] = useState<Unit>("px");
  const [msg, setMsg] = useState("");
  const slide = deck.slides()[cur];
  const shapes = slide ? slide.shapes.filter((s) => sel.includes(s.id)) : [];

  /** runs one edit over every selected element as one undo step */
  const each = (fn: (s: Shape) => void) => {
    try {
      deck.batch(() => shapes.forEach(fn));
      setMsg("");
      onChange();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "바꾸지 못했어요");
    }
  };

  if (!shapes.length) {
    return (
      <div className="flex flex-col gap-2 p-3 text-[12px] text-[var(--text)]">
        <h3 className="font-semibold">속성</h3>
        <p className="text-[var(--done)]">요소를 고르면 위치·크기·색·글자를 여기서 바꿀 수 있어요.</p>
        {slide && (
          <p className="text-[var(--done)]">
            슬라이드 {cur + 1} · {round(slide.width / EMU_PT)} × {round(slide.height / EMU_PT)} pt
          </p>
        )}
      </div>
    );
  }

  const u = UNIT_EMU[unit];
  const num = (get: (s: Shape) => number) => shared(shapes, (s) => round(get(s) / u));
  const textable = shapes.every((s) => s.textable && (s.kind === "text" || s.kind === "shape"));
  const firstRun = shapes[0].paras.find((p: Para) => p.runs.length)?.runs[0];
  const firstPara = shapes[0].paras[0];
  const fill = shared(shapes, (s) => s.fill);
  const fillMixed = !shapes.every((s) => s.fill === shapes[0].fill);

  const setBoxField = (field: "x" | "y" | "w" | "h", v: number) => {
    const emu = v * u;
    each((s) => deck.setBox(cur, s.id, { x: s.x, y: s.y, w: s.w, h: s.h, [field]: emu }));
  };

  return (
    <div className="flex flex-col gap-4 p-3 text-[12px] text-[var(--text)]">
      <header className="flex items-center justify-between">
        <h3 className="font-semibold">{shapes.length > 1 ? `${shapes.length}개 선택` : shapes[0].name || "요소"}</h3>
        <div className="flex rounded-md bg-[var(--chip)] p-0.5">
          {(["px", "pt"] as Unit[]).map((x) => (
            <button
              key={x}
              type="button"
              onClick={() => setUnit(x)}
              className={`rounded px-2 py-0.5 ${unit === x ? "bg-white shadow-sm" : "opacity-60"}`}
            >
              {x}
            </button>
          ))}
        </div>
      </header>

      <Group title="위치·크기">
        <div className="grid grid-cols-2 gap-2">
          <NumField label="X" value={num((s) => s.x)} onCommit={(v) => setBoxField("x", v)} />
          <NumField label="Y" value={num((s) => s.y)} onCommit={(v) => setBoxField("y", v)} />
          <NumField label="W" value={num((s) => s.w)} onCommit={(v) => setBoxField("w", v)} />
          <NumField label="H" value={num((s) => s.h)} onCommit={(v) => setBoxField("h", v)} />
        </div>
        <NumField label="회전°" value={shared(shapes, (s) => s.rot)} onCommit={(v) => each((s) => deck.setRotation(cur, s.id, v))} />
      </Group>

      <Group title="채우기">
        <div className="flex items-center gap-2">
          <input
            type="color"
            aria-label="채우기 색"
            disabled={fill === null}
            value={typeof fill === "string" && /^#[0-9a-f]{6}$/i.test(fill) ? fill.toLowerCase() : "#ffffff"}
            onChange={(e) => each((s) => deck.setFill(cur, s.id, e.target.value))}
            className="size-7 cursor-pointer rounded border border-[var(--line)] disabled:opacity-40"
          />
          <span className="flex-1 truncate font-mono text-[11px] opacity-70">{fillMixed ? "여러 값" : fill ?? "없음"}</span>
          <button
            type="button"
            className="rounded-md bg-[var(--chip)] px-2 py-1 hover:opacity-80"
            onClick={() => each((s) => deck.setFill(cur, s.id, s.fill ? null : "#ffffff"))}
          >
            {fill === null ? "채우기 넣기" : "채우기 빼기"}
          </button>
        </div>
      </Group>

      {textable && (
        <Group title="글자">
          <div className="grid grid-cols-2 gap-2">
            <NumField
              label="크기 pt"
              value={shared(shapes, (s) => s.paras.find((p) => p.runs.length)?.runs[0]?.size ?? null)}
              onCommit={(v) => each((s) => deck.setTextStyle(cur, s.id, { size: v }))}
            />
            <label className="flex items-center gap-2">
              <span className="w-10 opacity-70">색</span>
              <input
                type="color"
                aria-label="글자 색"
                value={firstRun && /^#[0-9a-f]{6}$/i.test(firstRun.color) ? firstRun.color.toLowerCase() : "#2b2520"}
                onChange={(e) => each((s) => deck.setTextStyle(cur, s.id, { color: e.target.value }))}
                className="size-6 cursor-pointer rounded border border-[var(--line)]"
              />
            </label>
          </div>
          <div className="flex gap-1">
            <Toggle label="굵게" on={!!firstRun?.bold} onClick={() => each((s) => deck.setTextStyle(cur, s.id, { bold: !firstRun?.bold }))}>
              <b>B</b>
            </Toggle>
            <Toggle label="기울임" on={!!firstRun?.italic} onClick={() => each((s) => deck.setTextStyle(cur, s.id, { italic: !firstRun?.italic }))}>
              <i>I</i>
            </Toggle>
            {(
              [
                ["l", "왼쪽"],
                ["ctr", "가운데"],
                ["r", "오른쪽"],
                ["just", "양쪽"],
              ] as const
            ).map(([v, label]) => (
              <Toggle
                key={v}
                label={label}
                on={firstPara?.align === v}
                onClick={() => each((s) => deck.setTextStyle(cur, s.id, { align: v }))}
              >
                {label.slice(0, 1)}
              </Toggle>
            ))}
          </div>
        </Group>
      )}

      {msg && <p className="text-[11px] text-[var(--block-ink)]">{msg}</p>}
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

/** a number that commits on Enter or blur; "여러 값" when the selection disagrees */
function NumField({ label, value, onCommit }: { label: string; value: number | string | null; onCommit(v: number): void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? (value == null ? "" : String(value));
  const commit = () => {
    if (draft == null) return;
    setDraft(null);
    const n = Number(draft);
    if (draft.trim() !== "" && Number.isFinite(n) && n !== Number(value)) onCommit(n);
  };
  return (
    <label className="flex items-center gap-2">
      <span className="w-12 shrink-0 opacity-70">{label}</span>
      <input
        inputMode="decimal"
        aria-label={label}
        value={shown}
        placeholder={value == null ? "여러 값" : undefined}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          if (e.key === "Escape") setDraft(null);
        }}
        className="min-w-0 flex-1 rounded-md border border-[var(--line)] bg-white px-2 py-1 font-mono text-[12px] text-[var(--text)] outline-none focus:border-[var(--navy)]"
      />
    </label>
  );
}

function Toggle({ label, on, onClick, children }: { label: string; on: boolean; onClick(): void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={on}
      title={label}
      onClick={onClick}
      className={`grid h-7 min-w-7 flex-1 place-items-center rounded-md text-[12px] ${on ? "bg-[var(--navy)] text-[var(--me-fg)]" : "bg-[var(--chip)] hover:opacity-80"}`}
    >
      {children}
    </button>
  );
}
