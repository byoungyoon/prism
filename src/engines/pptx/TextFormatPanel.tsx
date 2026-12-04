// The text section's extra rows: font, underline / strikethrough, bullets / numbering, line spacing
// and where the text sits in its box. Changes apply to every selected text shape as one undo step.
import type { ReactNode } from "react";
import type { Deck, Shape } from "./model";
import { FONTS, LINE_SPACINGS, setTextFormat, textFormatOf, type Anchor, type ListKind, type TextFormat } from "./textFormat";

interface Props {
  deck: Deck;
  cur: number;
  shapes: Shape[];
  onChange(): void;
  onError(msg: string): void;
}

const IS_MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const M = IS_MAC ? "⌘" : "Ctrl+";

export function TextFormatPanel({ deck, cur, shapes, onChange, onError }: Props) {
  if (!shapes.length) return null;
  const f = textFormatOf(deck, cur, shapes[0]);
  const fontShared = shapes.every((s) => textFormatOf(deck, cur, s).font === f.font);
  const apply = (patch: Partial<TextFormat>) => {
    try {
      setTextFormat(deck, cur, shapes.map((s) => s.id), patch);
      onError("");
      onChange();
    } catch (e) {
      onError(e instanceof Error ? e.message : "바꾸지 못했어요");
    }
  };
  const fonts = FONTS.some((x) => x.name === f.font) ? FONTS : [...FONTS, { name: f.font, label: f.font }];
  const spacing = LINE_SPACINGS.some((x) => Math.abs(x - f.lineSpacing) < 0.005) ? LINE_SPACINGS : [...LINE_SPACINGS, f.lineSpacing].sort((a, b) => a - b);

  return (
    <div className="flex flex-col gap-2" data-testid="text-format">
      <label className="flex items-center gap-2">
        <span className="w-12 shrink-0 opacity-70">글꼴</span>
        <select
          aria-label="글꼴"
          value={fontShared ? f.font : "__mixed"}
          onChange={(e) => apply({ font: e.target.value })}
          className="min-w-0 flex-1 rounded-md border border-[var(--line)] bg-white px-1.5 py-1 text-[12px] text-[var(--text)] outline-none focus:border-[var(--navy)]"
        >
          {!fontShared && (
            <option value="__mixed" disabled>
              여러 글꼴
            </option>
          )}
          {fonts.map((x) => (
            <option key={x.name || "theme"} value={x.name} style={{ fontFamily: x.name || undefined }}>
              {x.label}
            </option>
          ))}
        </select>
      </label>

      <div className="flex gap-1">
        <Btn label={`밑줄 (${M}U)`} on={f.underline} onClick={() => apply({ underline: !f.underline })}>
          <span className="underline">U</span>
        </Btn>
        <Btn label="취소선" on={f.strike} onClick={() => apply({ strike: !f.strike })}>
          <span className="line-through">S</span>
        </Btn>
        <span className="w-1" />
        {(
          [
            ["none", "목록 없음", "—"],
            ["bullet", "글머리 기호", "•"],
            ["number", "번호 매기기", "1."],
          ] as [ListKind, string, string][]
        ).map(([v, label, icon]) => (
          <Btn key={v} label={label} on={f.list === v} onClick={() => apply({ list: v })}>
            {icon}
          </Btn>
        ))}
      </div>

      <label className="flex items-center gap-2">
        <span className="w-12 shrink-0 opacity-70">줄 간격</span>
        <select
          aria-label="줄 간격"
          value={String(spacing.find((x) => Math.abs(x - f.lineSpacing) < 0.005) ?? f.lineSpacing)}
          onChange={(e) => apply({ lineSpacing: Number(e.target.value) })}
          className="min-w-0 flex-1 rounded-md border border-[var(--line)] bg-white px-1.5 py-1 font-mono text-[12px] text-[var(--text)] outline-none focus:border-[var(--navy)]"
        >
          {spacing.map((x) => (
            <option key={x} value={String(x)}>
              {x.toFixed(x * 10 === Math.round(x * 10) ? 1 : 2)}
            </option>
          ))}
        </select>
      </label>

      <div className="flex items-center gap-2">
        <span className="w-12 shrink-0 opacity-70">세로 위치</span>
        <div className="flex flex-1 gap-1">
          {(
            [
              ["t", "위"],
              ["ctr", "가운데"],
              ["b", "아래"],
            ] as [Anchor, string][]
          ).map(([v, label]) => (
            <Btn key={v} label={`글자를 ${label}${v === "ctr" ? "에" : "로"}`} on={f.anchor === v} onClick={() => apply({ anchor: v })}>
              {label}
            </Btn>
          ))}
        </div>
      </div>
    </div>
  );
}

function Btn({ label, on, onClick, children }: { label: string; on: boolean; onClick(): void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={on}
      title={label}
      onClick={onClick}
      className={`grid h-7 min-w-7 flex-1 place-items-center rounded-md px-1 text-[12px] ${on ? "bg-[var(--navy)] text-[var(--me-fg)]" : "bg-[var(--chip)] hover:opacity-80"}`}
    >
      {children}
    </button>
  );
}
