// The 모드 button that takes the 확장 button's place in the top bar. A small popover on a computer,
// a sheet from the bottom on a phone. The list comes from MODES (registry.ts).
import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { MODES, modeById } from "./registry";
import { useWorkMode } from "./store";
import { useNarrow } from "./useNarrow";

export function ModeButton() {
  const mode = useWorkMode((s) => s.mode);
  const setMode = useWorkMode((s) => s.setMode);
  const narrow = useNarrow();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const current = modeById(mode) ?? MODES[0];

  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("pointerdown", outside);
    window.addEventListener("keydown", esc);
    return () => {
      window.removeEventListener("pointerdown", outside);
      window.removeEventListener("keydown", esc);
    };
  }, [open]);

  const list = (
    <div role="menu" aria-label="작업 모드" className="flex flex-col gap-1 p-1.5">
      {MODES.map((m) => {
        const on = m.id === mode;
        return (
          <button
            key={m.id}
            role="menuitemradio"
            aria-checked={on}
            onClick={() => {
              setMode(m.id);
              setOpen(false);
            }}
            className="flex min-h-11 items-center gap-3 rounded-xl border-0 bg-transparent px-3 py-2 text-left hover:bg-[var(--chip)]"
            style={{ background: on ? "var(--chip)" : undefined }}
          >
            <span aria-hidden="true" className="text-[18px]">{m.emoji}</span>
            <span className="flex min-w-0 flex-auto flex-col">
              <b className="text-[13.5px] font-semibold text-[var(--text)]">{m.name}</b>
              <small className="truncate text-[12px] text-ink-2">{m.desc}</small>
            </span>
            {on && <span aria-hidden="true" className="text-[13px] font-semibold" style={{ color: "var(--work-ink)" }}>✓</span>}
          </button>
        );
      })}
    </div>
  );

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        title="작업 모드 바꾸기"
        className="flex min-h-9 items-center gap-1.5 rounded-full bg-transparent px-3 text-[12.5px] hover:bg-[var(--chip)] max-[480px]:px-2"
        style={{ border: "1px solid var(--line)" }}
      >
        <span aria-hidden="true">🎛</span>
        <span>모드</span>
        <span className="font-semibold">{current.name}</span>
      </button>
      <AnimatePresence>
        {open &&
          (narrow ? (
            <>
              <motion.div key="backdrop" className="fixed inset-0 z-40 bg-black/25" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setOpen(false)} />
              <motion.div
                key="sheet"
                role="dialog"
                aria-label="작업 모드"
                className="fixed inset-x-0 bottom-0 z-50 rounded-t-3xl p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
                style={{ background: "var(--bg2)", borderTop: "1px solid var(--line)" }}
                initial={{ y: "100%" }}
                animate={{ y: 0 }}
                exit={{ y: "100%" }}
                transition={{ type: "spring", stiffness: 320, damping: 34 }}
              >
                {list}
              </motion.div>
            </>
          ) : (
            <motion.div
              key="popover"
              role="dialog"
              aria-label="작업 모드"
              className="absolute top-full right-0 z-50 mt-2 w-[260px] rounded-2xl shadow-lg"
              style={{ background: "var(--bg2)", border: "1px solid var(--line)" }}
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.14 }}
            >
              {list}
            </motion.div>
          ))}
      </AnimatePresence>
    </div>
  );
}
