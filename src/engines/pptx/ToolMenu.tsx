// A small drop-down for the PPTX tool bar: one button that opens a list of actions.
// Closes on a pick, a click outside or Esc. Used to keep the tool bar on one line.
import { useEffect, useRef, useState, type ReactNode } from "react";

export interface MenuItem {
  label: string;
  /** a shortcut shown on the right (e.g. "⇧⌘Z") */
  hint?: string;
  title?: string;
  disabled?: boolean;
  /** shows a check mark (e.g. the shape tool in use) */
  checked?: boolean;
  /** a thin line above this item */
  sep?: boolean;
  run(): void;
}

export function ToolMenu({
  label,
  ariaLabel,
  title,
  items,
  align = "left",
  className = "rounded-md px-2 py-1 hover:bg-[var(--chip)]",
  style,
  disabled,
}: {
  label: ReactNode;
  ariaLabel?: string;
  title?: string;
  items: MenuItem[];
  /** which edge of the button the list lines up with */
  align?: "left" | "right";
  className?: string;
  style?: React.CSSProperties;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !box.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", close);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("keydown", close);
    };
  }, [open]);
  return (
    <div ref={box} className="relative flex">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={ariaLabel}
        title={title}
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
        className={`${className} disabled:opacity-35`}
        style={style}
      >
        {label}
      </button>
      {open && (
        <div
          role="menu"
          aria-label={ariaLabel ?? (typeof label === "string" ? label : undefined)}
          className={`absolute top-full z-30 mt-1 min-w-44 rounded-xl p-1 text-[12.5px] ${align === "right" ? "right-0" : "left-0"}`}
          style={{ background: "var(--bg1)", backdropFilter: "blur(16px)", border: "1px solid var(--glass-border)", boxShadow: "var(--shadow)", color: "var(--text)" }}
        >
          {items.map((it) => (
            <div key={it.label}>
              {it.sep && <div className="mx-1.5 my-1 h-px bg-[var(--line)]" />}
              <button
                type="button"
                role={it.checked == null ? "menuitem" : "menuitemradio"}
                aria-checked={it.checked}
                title={it.title}
                disabled={it.disabled}
                onClick={() => {
                  setOpen(false);
                  it.run();
                }}
                className="flex w-full items-center gap-2 whitespace-nowrap rounded-md px-2.5 py-1.5 text-left hover:bg-[var(--chip)] disabled:opacity-35 disabled:hover:bg-transparent"
              >
                {it.checked != null && <span className="w-3 text-center">{it.checked ? "✓" : ""}</span>}
                <span className="flex-auto">{it.label}</span>
                {it.hint && <span className="text-[11px] text-[var(--done)]">{it.hint}</span>}
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
