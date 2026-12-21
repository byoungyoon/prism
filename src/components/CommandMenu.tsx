// The '/' command popup over a 총괄 chat's box (T-293): opens when the box starts with "/", filters as
// more is typed, moves with ↑↓ or the mouse, and Enter/Tab puts the pick in the box (Esc closes it).
import { useEffect, useMemo, useState, type KeyboardEvent } from "react";
import { motion, AnimatePresence } from "motion/react";
import { isComplete, popupItems, type PopupItem } from "../lib/chatCommands";
import { clock } from "../data/types";
import type { CommandNote } from "../lib/chatCommands";

/** the popup's state for one box: call `onKey` from the box's keydown first; it returns true when it used the key */
export function useCommandMenu(draft: string, setDraft: (text: string) => void, enabled = true) {
  const items = useMemo(() => (enabled ? popupItems(draft) : []), [draft, enabled]);
  const [index, setIndex] = useState(0);
  const [closedFor, setClosedFor] = useState<string | null>(null);
  // a new text starts at the top of the list again
  useEffect(() => setIndex(0), [draft]);
  const open = items.length > 0 && closedFor !== draft;
  const pick = (item: PopupItem) => setDraft(item.insert);
  const onKey = (e: KeyboardEvent<HTMLInputElement>): boolean => {
    if (!open || e.nativeEvent.isComposing) return false;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const d = e.key === "ArrowDown" ? 1 : -1;
      setIndex((i) => (i + d + items.length) % items.length);
      return true;
    }
    if (e.key === "Escape") {
      setClosedFor(draft);
      return true;
    }
    if (e.key === "Enter" || e.key === "Tab") {
      const item = items[Math.min(index, items.length - 1)];
      // Enter on a complete command runs it (the caller submits); otherwise the pick goes into the box
      if (e.key === "Enter" && isComplete(item, draft)) return false;
      e.preventDefault();
      pick(item);
      return true;
    }
    return false;
  };
  return { open, items, index, setIndex, pick, onKey };
}

/** the popup itself, placed above the box (the parent is `relative`) */
export function CommandMenu({ menu }: { menu: ReturnType<typeof useCommandMenu> }) {
  const { open, items, index, setIndex, pick } = menu;
  return (
    <AnimatePresence>
      {open && (
        <motion.ul
          role="listbox"
          aria-label="명령 목록"
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 4 }}
          transition={{ type: "spring", stiffness: 420, damping: 32 }}
          className="absolute right-3 bottom-[calc(100%-4px)] left-3 z-30 m-0 flex max-h-[260px] list-none flex-col gap-0.5 overflow-y-auto rounded-xl p-1"
          style={{ background: "var(--bg2)", border: "1px solid var(--glass-border)", boxShadow: "var(--shadow)" }}
        >
          {items.map((item, i) => (
            <li key={item.insert}>
              <button
                role="option"
                aria-selected={i === index}
                onMouseEnter={() => setIndex(i)}
                onMouseDown={(e) => {
                  e.preventDefault(); // keep focus in the box
                  pick(item);
                }}
                className="flex w-full items-center gap-2 rounded-lg border-0 px-2.5 py-1.5 text-left text-[13px]"
                style={{ background: i === index ? "var(--chip)" : "transparent" }}
              >
                <span className="shrink-0 font-medium whitespace-nowrap">{item.label}</span>
                <span className="min-w-0 flex-auto truncate text-[12px] text-ink-2">{item.desc}</span>
              </button>
            </li>
          ))}
        </motion.ul>
      )}
    </AnimatePresence>
  );
}

/** a command's result: one centred line in the chat */
export function CommandNoteLine({ note }: { note: CommandNote }) {
  return (
    <div role="status" className="flex max-w-full items-center justify-center gap-2 self-center text-center text-[12px] leading-normal text-ink-2 select-text">
      <span className="shrink-0 text-[11px]">{clock(note.at)}</span>
      <span className="rounded-full px-3 py-1" style={{ background: "var(--chip)" }}>
        {note.text}
      </span>
    </div>
  );
}
