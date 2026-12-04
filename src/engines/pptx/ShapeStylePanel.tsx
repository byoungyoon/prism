// The 선·채우기 part of the right column: fill color and transparency (or no fill), line color ·
// width · dash · arrow ends (or no line), and a shadow switch. Every change applies to all the
// selected elements as one undo step (shapeStyle.ts); "여러 값" shows when they disagree.
import { useEffect, useState, type ReactNode } from "react";
import { EMU_PT, type Deck, type Shape } from "./model";
import {
  ARROW_CHOICES,
  DASH_CHOICES,
  setFillStyle,
  setLineStyle,
  setShadow,
  splitColor,
  type ArrowEnd,
  type LineDash,
  type LinePatch,
} from "./shapeStyle";

interface Props {
  deck: Deck;
  cur: number;
  shapes: Shape[];
  onChange(): void;
}

/** elements that carry their own spPr (line and fill) */
const styleable = (s: Shape) => ["shape", "text", "line", "pic"].includes(s.kind);

function same<T>(list: Shape[], get: (s: Shape) => T): T | null {
  if (!list.length) return null;
  const v = get(list[0]);
  return list.every((s) => get(s) === v) ? v : null;
}

const DEFAULT_LINE = "#2b2520";
const DEFAULT_FILL = "#4472c4";

export function ShapeStylePanel({ deck, cur, shapes: all, onChange }: Props) {
  const shapes = all.filter(styleable);
  const [msg, setMsg] = useState("");
  // the slider moves freely; the file changes when it is let go
  const [alphaDraft, setAlphaDraft] = useState<number | null>(null);
  useEffect(() => setAlphaDraft(null), [deck.version, cur]);
  if (!shapes.length) return null;
  const ids = shapes.map((s) => s.id);

  const run = (fn: () => void) => {
    try {
      fn();
      setMsg("");
      onChange();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "바꾸지 못했어요");
    }
  };
  const line = (patch: LinePatch) => run(() => setLineStyle(deck, cur, ids, patch));

  // fill
  const fillable = shapes.filter((s) => s.kind !== "line" && s.kind !== "pic");
  const fillIds = fillable.map((s) => s.id);
  const fillOf = (s: Shape) => splitColor(s.fill);
  const noFill = fillable.length > 0 && fillable.every((s) => !s.fill);
  const fillHex = same(fillable, (s) => fillOf(s)?.hex ?? null);
  const alpha = same(fillable, (s) => (s.fill ? Math.round((fillOf(s)?.alpha ?? 1) * 100) : null));
  const shownAlpha = alphaDraft ?? alpha ?? 100;

  // line
  const noLine = shapes.every((s) => !s.line);
  const lineHex = same(shapes, (s) => (s.line ? splitColor(s.line.color)?.hex ?? null : null));
  const widthPt = same(shapes, (s) => (s.line ? Math.round((s.line.width / EMU_PT) * 100) / 100 : null));
  const dash = same(shapes, (s) => s.line?.dash ?? "solid");
  const lines = shapes.filter((s) => s.kind === "line");
  const head = same(lines, (s) => s.line?.head ?? "none");
  const tail = same(lines, (s) => s.line?.tail ?? "none");

  const shadow = shapes.every((s) => !!s.shadow);

  return (
    <>
      {fillable.length > 0 && (
        <Group title="채우기">
          <div className="flex items-center gap-2">
            <input
              type="color"
              aria-label="채우기 색"
              value={fillHex ?? "#ffffff"}
              onChange={(e) => run(() => setFillStyle(deck, cur, fillIds, { color: e.target.value }))}
              className="size-7 cursor-pointer rounded border border-[var(--line)]"
            />
            <span className="flex-1 truncate font-mono text-[11px] opacity-70">{noFill ? "없음" : fillHex ?? "여러 값"}</span>
            <Chip on={noFill} label="채우기 없음" onClick={() => run(() => setFillStyle(deck, cur, fillIds, noFill ? { color: DEFAULT_FILL } : { none: true }))} />
          </div>
          <label className="flex items-center gap-2">
            <span className="w-12 shrink-0 opacity-70">투명도</span>
            <input
              type="range"
              aria-label="채우기 투명도"
              min={0}
              max={100}
              step={5}
              disabled={noFill}
              // 0 = solid, 100 = clear (the way PowerPoint words it)
              value={100 - shownAlpha}
              onChange={(e) => setAlphaDraft(100 - Number(e.target.value))}
              onPointerUp={() => alphaDraft != null && run(() => setFillStyle(deck, cur, fillIds, { alpha: alphaDraft / 100 }))}
              onKeyUp={() => alphaDraft != null && run(() => setFillStyle(deck, cur, fillIds, { alpha: alphaDraft / 100 }))}
              className="min-w-0 flex-1 accent-[var(--navy)] disabled:opacity-40"
            />
            <span className="w-9 text-right font-mono text-[11px] opacity-70">{alpha == null && alphaDraft == null ? "—" : `${100 - shownAlpha}%`}</span>
          </label>
        </Group>
      )}

      <Group title="선">
        <div className="flex items-center gap-2">
          <input
            type="color"
            aria-label="선 색"
            value={lineHex ?? DEFAULT_LINE}
            onChange={(e) => line({ color: e.target.value })}
            className="size-7 cursor-pointer rounded border border-[var(--line)]"
          />
          <span className="flex-1 truncate font-mono text-[11px] opacity-70">{noLine ? "없음" : lineHex ?? "여러 값"}</span>
          <Chip on={noLine} label="선 없음" onClick={() => line(noLine ? { color: DEFAULT_LINE, width: shapes[0].line?.width ?? 12700 } : { none: true })} />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <label className="flex items-center gap-2">
            <span className="shrink-0 opacity-70">두께</span>
            <select
              aria-label="선 두께"
              value={widthPt == null ? "" : String(widthPt)}
              onChange={(e) => line({ width: Number(e.target.value) * EMU_PT })}
              className={SELECT}
            >
              {widthPt == null && <option value="">여러 값</option>}
              {[...new Set([0.25, 0.5, 0.75, 1, 1.5, 2.25, 3, 4.5, 6, ...(widthPt != null ? [widthPt] : [])])]
                .sort((a, b) => a - b)
                .map((w) => (
                  <option key={w} value={String(w)}>
                    {w}pt
                  </option>
                ))}
            </select>
          </label>
          <label className="flex items-center gap-2">
            <span className="shrink-0 opacity-70">모양</span>
            <select aria-label="점선 종류" value={dash ?? ""} onChange={(e) => line({ dash: e.target.value as LineDash })} className={SELECT}>
              {dash == null && <option value="">여러 값</option>}
              {dash != null && !DASH_CHOICES.some(([v]) => v === dash) && <option value={dash}>{dash}</option>}
              {DASH_CHOICES.map(([v, label]) => (
                <option key={v} value={v}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </div>
        {lines.length > 0 && (
          <div className="grid grid-cols-2 gap-2">
            <ArrowSelect label="시작" value={head} onPick={(v) => run(() => setLineStyle(deck, cur, lines.map((s) => s.id), { head: v }))} />
            <ArrowSelect label="끝" value={tail} onPick={(v) => run(() => setLineStyle(deck, cur, lines.map((s) => s.id), { tail: v }))} />
          </div>
        )}
      </Group>

      <Group title="효과">
        <label className="flex cursor-pointer items-center gap-2">
          <input type="checkbox" aria-label="그림자" checked={shadow} onChange={() => run(() => setShadow(deck, cur, ids, !shadow))} className="accent-[var(--navy)]" />
          <span>그림자</span>
        </label>
      </Group>

      {msg && <p className="text-[11px] text-[var(--block-ink)]">{msg}</p>}
    </>
  );
}

const SELECT = "min-w-0 flex-1 rounded-md border border-[var(--line)] bg-white px-1 py-1 text-[12px] text-[var(--text)] outline-none focus:border-[var(--navy)]";

function ArrowSelect({ label, value, onPick }: { label: string; value: ArrowEnd | null; onPick(v: ArrowEnd): void }) {
  return (
    <label className="flex items-center gap-2">
      <span className="shrink-0 opacity-70">{label}</span>
      <select aria-label={`${label} 화살표`} value={value ?? ""} onChange={(e) => onPick(e.target.value as ArrowEnd)} className={SELECT}>
        {value == null && <option value="">여러 값</option>}
        {ARROW_CHOICES.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </label>
  );
}

function Chip({ on, label, onClick }: { on: boolean; label: string; onClick(): void }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={`rounded-md px-2 py-1 ${on ? "bg-[var(--navy)] text-[var(--me-fg)]" : "bg-[var(--chip)] hover:opacity-80"}`}
    >
      {label}
    </button>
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
