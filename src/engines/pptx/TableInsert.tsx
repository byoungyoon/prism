// The tool bar's 표 button: a grid like PowerPoint's — move the mouse over it to pick rows × columns
// (up to 10 × 8), click to put the table in the middle of the current slide. The new table is selected.
import { useEffect, useRef, useState } from "react";
import type { Deck } from "./model";
import { insertTable } from "./tableEdit";

const MAX_C = 10;
const MAX_R = 8;

export function TableInsert({ deck, slide, onInserted, onError }: { deck: Deck; slide: number; onInserted(id: number): void; onError?(msg: string): void }) {
  const [open, setOpen] = useState(false);
  const [pick, setPick] = useState({ r: 0, c: 0 });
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
  const put = (r: number, c: number) => {
    setOpen(false);
    try {
      onInserted(insertTable(deck, slide, r, c));
    } catch (e) {
      onError?.(e instanceof Error ? e.message : "표를 넣지 못했어요");
    }
  };
  return (
    <div ref={box} className="relative flex">
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        title="표 넣기 (행·열 수를 골라요)"
        onClick={() => {
          setPick({ r: 0, c: 0 });
          setOpen((o) => !o);
        }}
        className="rounded-md px-2 py-1 hover:bg-[var(--chip)]"
      >
        표 ▾
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="표 넣기"
          className="absolute top-full left-0 z-30 mt-1 rounded-xl p-2 text-[11.5px]"
          style={{ background: "var(--bg1)", backdropFilter: "blur(16px)", border: "1px solid var(--glass-border)", boxShadow: "var(--shadow)", color: "var(--text)" }}
          onPointerLeave={() => setPick({ r: 0, c: 0 })}
        >
          <div className="px-1 pb-1.5 text-[11px]" aria-live="polite">
            {pick.r && pick.c ? `${pick.r}행 × ${pick.c}열 표` : "표 넣기"}
          </div>
          <div className="grid gap-[3px]" style={{ gridTemplateColumns: `repeat(${MAX_C}, 18px)` }}>
            {Array.from({ length: MAX_R * MAX_C }, (_, i) => {
              const r = Math.floor(i / MAX_C) + 1;
              const c = (i % MAX_C) + 1;
              const on = r <= pick.r && c <= pick.c;
              return (
                <button
                  key={i}
                  type="button"
                  aria-label={`${r}행 ${c}열 표`}
                  data-cell={`${r}x${c}`}
                  onPointerEnter={() => setPick({ r, c })}
                  onFocus={() => setPick({ r, c })}
                  onClick={() => put(r, c)}
                  className="size-[18px] rounded-[3px] border"
                  style={{ borderColor: on ? "var(--navy)" : "var(--line)", background: on ? "rgba(var(--navy-rgb),0.22)" : "var(--bg2)" }}
                />
              );
            })}
          </div>
          <div className="mt-1.5 px-1 text-[10.5px] text-[var(--done)]">칸을 더블클릭해 글을 써요 · Tab 다음 칸</div>
        </div>
      )}
    </div>
  );
}
