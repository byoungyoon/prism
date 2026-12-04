// The shortcut help (? key or the 단축키 button) and the 피그마식 / 파워포인트식 picker it shares
// with the settings screen.
import { useEffect, useRef } from "react";
import { KEY_STYLES, shortcutList, useKeyStyle } from "./keymap";

/** two choices side by side; the pick is saved on this device right away */
export function KeyStylePicker({ compact }: { compact?: boolean }) {
  const [style, setStyle] = useKeyStyle();
  return (
    <div role="radiogroup" aria-label="단축키 방식" className={compact ? "flex gap-1" : "grid gap-2"} style={compact ? undefined : { gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))" }}>
      {KEY_STYLES.map((k) => {
        const on = style === k.id;
        return (
          <button
            key={k.id}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => setStyle(k.id)}
            className={compact ? "flex-1 rounded-lg px-2 py-1.5 text-[12px] font-semibold" : "flex flex-col items-start gap-0.5 rounded-xl px-4 py-3 text-left"}
            style={{
              background: on ? (compact ? "var(--navy)" : "var(--glass2)") : "transparent",
              color: on && compact ? "var(--me-fg)" : "var(--text)",
              border: `1.5px solid ${on ? "var(--navy)" : "var(--line)"}`,
            }}
          >
            {compact ? (
              k.label
            ) : (
              <>
                <span className="text-[13px] font-semibold">{k.label}</span>
                <span className="text-[11.5px] leading-snug text-ink-2">{k.note}</span>
              </>
            )}
          </button>
        );
      })}
    </div>
  );
}

export function ShortcutHelp({ onClose }: { onClose(): void }) {
  const [style] = useKeyStyle();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const out = (e: PointerEvent) => {
      const t = e.target as Node;
      if (box.current?.contains(t) || (t instanceof Element && t.closest("[data-shortcut-button]"))) return;
      onClose();
    };
    window.addEventListener("pointerdown", out, true);
    return () => window.removeEventListener("pointerdown", out, true);
  }, [onClose]);
  return (
    <div
      ref={box}
      role="dialog"
      aria-label="단축키"
      className="absolute right-2 top-11 z-30 flex max-h-[calc(100%-56px)] w-[320px] flex-col gap-2.5 overflow-y-auto rounded-2xl p-3 text-[12px] text-[var(--text)]"
      style={{ background: "var(--bg2, #fff)", border: "1px solid var(--line)", boxShadow: "var(--shadow, 0 8px 28px rgba(0,0,0,.18))" }}
    >
      <div className="flex items-center justify-between">
        <span className="text-[13px] font-semibold">단축키</span>
        <button type="button" aria-label="닫기" onClick={onClose} className="rounded-md px-1.5 text-[14px] leading-none hover:bg-[var(--chip)]">
          ×
        </button>
      </div>
      <KeyStylePicker compact />
      <span className="text-[11px] leading-snug text-ink-2">{KEY_STYLES.find((k) => k.id === style)?.note}. 글자를 고치는 중에는 도구 키가 글자로 들어가요.</span>
      {shortcutList(style).map((g) => (
        <div key={g.title} className="flex flex-col gap-1">
          <span className="text-[11px] font-semibold text-ink-2">{g.title}</span>
          {g.rows.map(([k, what]) => (
            <div key={k + what} className="flex items-center justify-between gap-3">
              <span>{what}</span>
              <kbd className="shrink-0 rounded-md px-1.5 py-0.5 font-sans text-[11px]" style={{ background: "var(--chip)", border: "1px solid var(--line)" }}>
                {k}
              </kbd>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
