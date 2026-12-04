// 도구줄 '더보기': 덜 쓰는 도구(표·정렬·모양 복사·단축키 …)를 작은 판 안에 모아 둔다.
// 판 안의 버튼을 누르면 닫힌다. 다만 또 다른 목록을 여는 버튼(표 ▾, 정렬 ▾)은 그 목록을 고를 때까지 열어 둔다.
import { useEffect, useRef, useState, type ReactNode } from "react";

export function MoreTools({ children, active, note }: { children: ReactNode; active?: boolean; note?: string }) {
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
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="더보기"
        title={note ?? "표 · 정렬 · 모양 복사 · 단축키"}
        onClick={() => setOpen((o) => !o)}
        className={`rounded-md px-2 py-1 ${active ? "bg-[var(--navy)] text-[var(--me-fg)]" : "hover:bg-[var(--chip)]"}`}
      >
        {active && note ? `${note} ▾` : "더보기 ▾"}
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="더보기"
          className="absolute top-full left-0 z-30 mt-1 flex w-max flex-col items-stretch gap-0.5 rounded-xl p-1.5 text-[12.5px]"
          style={{ background: "var(--bg1)", backdropFilter: "blur(16px)", border: "1px solid var(--glass-border)", boxShadow: "var(--shadow)", color: "var(--text)" }}
          onClick={(e) => {
            const btn = (e.target as HTMLElement).closest("button");
            // a button that opens its own list keeps this open until something in that list is picked
            // (data-keep-open: 모양 복사는 두 번 누르기를 받으려고 열어 두고, 다음에 슬라이드를 누르면 닫힌다)
            if (btn && !btn.hasAttribute("aria-haspopup") && !btn.hasAttribute("data-keep-open")) setOpen(false);
          }}
        >
          {children}
        </div>
      )}
    </div>
  );
}
