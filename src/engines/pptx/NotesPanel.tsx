// The speaker notes under the board: a fold-away 노트 strip for the current slide. What is typed is
// written to the deck's own notesSlide (so PowerPoint shows it too) a moment after typing stops,
// when the field loses focus, or when another slide is picked — each write is one undo step.
import { useEffect, useRef, useState } from "react";
import type { Deck } from "./model";

export interface NotesPanelProps {
  deck: Deck;
  /** the slide (index in deck.slides()) whose notes are shown */
  slide: number;
  onChange(): void;
}

const OPEN_KEY = "prism.pptx.notesOpen";
const HEIGHT_KEY = "prism.pptx.notesHeight";
const readOpen = () => {
  try {
    return localStorage.getItem(OPEN_KEY) !== "0";
  } catch {
    return true;
  }
};
const readHeight = () => {
  try {
    const n = Number(localStorage.getItem(HEIGHT_KEY));
    return Number.isFinite(n) && n >= 60 ? Math.min(n, 480) : 110;
  } catch {
    return 110;
  }
};

const safeNotes = (deck: Deck, i: number) => {
  try {
    return deck.notes(i);
  } catch {
    return "";
  }
};

export function NotesPanel({ deck, slide, onChange }: NotesPanelProps) {
  const [open, setOpen] = useState(readOpen);
  const [height, setHeight] = useState(readHeight);
  const [draft, setDraft] = useState(() => safeNotes(deck, slide));
  const field = useRef<HTMLTextAreaElement>(null);
  /** what is typed but not yet written, and for which slide */
  const pending = useRef<{ slide: number; text: string } | null>(null);
  const timer = useRef<number | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const flush = () => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    const p = pending.current;
    pending.current = null;
    if (!p) return;
    try {
      if (p.slide < deck.slides().length && deck.notes(p.slide) !== p.text.replace(/\s+$/, "")) {
        deck.setNotes(p.slide, p.text);
        onChangeRef.current();
      }
    } catch (e) {
      console.warn(e);
    }
  };
  const flushRef = useRef(flush);
  flushRef.current = flush;

  // another slide (or another deck): write what was typed for the old one, then show the new one's
  useEffect(() => {
    setDraft(safeNotes(deck, slide));
    return () => flushRef.current();
  }, [deck, slide]);

  // a change from outside (undo, an agent, a reload) shows up unless the person is typing here
  useEffect(() => {
    if (pending.current || document.activeElement === field.current) return;
    setDraft(safeNotes(deck, slide));
  }, [deck, slide, deck.version]);

  useEffect(() => () => flushRef.current(), []);

  const type = (text: string) => {
    setDraft(text);
    pending.current = { slide, text };
    if (timer.current) clearTimeout(timer.current);
    timer.current = window.setTimeout(() => flushRef.current(), 700);
  };

  const toggle = () => {
    const next = !open;
    if (!next) flush();
    setOpen(next);
    try {
      localStorage.setItem(OPEN_KEY, next ? "1" : "0");
    } catch {
      /* private mode */
    }
  };

  /** drag the top edge to make the strip taller or shorter */
  const startResize = (e: React.PointerEvent) => {
    e.preventDefault();
    const y0 = e.clientY;
    const h0 = height;
    let last = h0;
    const move = (ev: PointerEvent) => {
      last = Math.max(60, Math.min(480, h0 + (y0 - ev.clientY)));
      setHeight(last);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      try {
        localStorage.setItem(HEIGHT_KEY, String(Math.round(last)));
      } catch {
        /* private mode */
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const count = deck.slides().length;
  const has = draft.trim().length > 0;

  return (
    <div data-notes-panel className="relative shrink-0 border-t border-[var(--line)] bg-[var(--bg2)] text-[12px]">
      {open && (
        <div
          role="separator"
          aria-orientation="horizontal"
          aria-label="노트 칸 높이"
          onPointerDown={startResize}
          className="absolute inset-x-0 -top-1 z-10 h-2 cursor-row-resize"
        />
      )}
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        title={open ? "노트 접기" : "발표자 노트 펼치기 — 발표 연습 화면과 파워포인트에서도 보여요"}
        className="flex w-full items-center gap-1.5 px-3 py-1 text-left text-[11.5px] font-semibold text-[var(--done)] hover:text-[var(--text)]"
      >
        <span aria-hidden className="inline-block w-3 text-[9px]">
          {open ? "▼" : "▶"}
        </span>
        노트
        <span className="font-normal">
          · {count ? slide + 1 : 0}번 슬라이드{!open && has ? ` — ${draft.split("\n")[0].slice(0, 60)}` : ""}
        </span>
      </button>
      {open && (
        <textarea
          ref={field}
          value={draft}
          disabled={!count}
          onChange={(e) => type(e.target.value)}
          onBlur={() => flush()}
          placeholder="발표할 때 볼 메모를 적어 보세요 (발표 연습 화면과 파워포인트 노트에 나와요)"
          aria-label={`${slide + 1}번 슬라이드 발표자 노트`}
          spellCheck={false}
          className="block w-full resize-none border-0 bg-transparent px-3 pb-2 text-[13px] leading-relaxed text-[var(--text)] outline-none placeholder:text-[var(--done)]"
          style={{ height }}
        />
      )}
    </div>
  );
}
