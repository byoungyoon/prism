// Left column: the slide list (thumbnails, reorder/duplicate/add/delete) and the current slide's
// elements (top first, groups expandable, names editable). Selection is shared with the canvas.
import { useEffect, useRef, useState, type DragEvent, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { SlideView } from "./SlideView";
import { actionFor, getKeyStyle } from "./keymap";
import { shapeLabel, type Deck, type Shape } from "./model";

const THUMB_W = 150;
/** the thumbnail button's p-1.5 on both sides */
const THUMB_PAD = 12;

interface Props {
  deck: Deck;
  cur: number;
  sel: number[];
  /** a slide thumbnail was picked: show that frame and clear the selection */
  onPickSlide(index: number): void;
  onSelect(ids: number[]): void;
  onChange(): void;
  /** slides whose content changed from outside (a reload): highlighted for a moment */
  flash?: number[];
  /** who is working on a slide now (Prism Slides: a worker's name, by slide index) */
  owners?: Record<number, string>;
  /** 이 장 다듬어 줘: the picked slides (by index) go to the polish sheet; no item when absent */
  onPolish?(slides: number[]): void;
}

export function LayersPanel({ deck, cur, sel, onPickSlide, onSelect, onChange, flash = [], owners = {}, onPolish }: Props) {
  const slides = deck.slides();
  const slide = slides[cur];
  const [msg, setMsg] = useState("");
  // thumbnails fit the list's inner width (the panel shrinks in a narrow window; scrollbar excluded)
  const listRef = useRef<HTMLOListElement>(null);
  const [thumbW, setThumbW] = useState(THUMB_W);
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const measure = () => setThumbW(Math.max(24, Math.min(THUMB_W, Math.floor(el.clientWidth - THUMB_PAD))));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  /** runs a deck edit, reports a refusal in words, and tells the parent */
  const act = (fn: () => number | void) => {
    try {
      const next = fn();
      setMsg("");
      onChange();
      return next;
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "바꾸지 못했어요");
      return undefined;
    }
  };

  // ── picked slides (PowerPoint-style: ⇧ click a range, ⌘ click one more) ──
  const n = slides.length;
  const [picked, setPicked] = useState<number[]>([cur]);
  const anchor = useRef(cur);
  // the canvas (or an undo) moved to another slide: that one alone is picked
  useEffect(() => {
    setPicked((p) => (p.includes(cur) ? p : [cur]));
    if (!picked.includes(cur)) anchor.current = cur;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cur]);
  const sorted = [...new Set(picked.filter((i) => i < n))].sort((a, b) => a - b);
  const chosen = sorted.length ? sorted : [Math.min(cur, n - 1)];

  /** keeps keys (Delete, ⌘D, ↑↓) on the list after a change: focus the current thumbnail */
  const focusThumb = (i: number) =>
    requestAnimationFrame(() => listRef.current?.querySelector<HTMLElement>(`[data-slide-thumb="${i}"]`)?.focus({ preventScroll: false }));
  const pick = (next: number[], at: number, focus = false) => {
    setPicked(next);
    onPickSlide(at);
    if (focus) focusThumb(at);
  };
  const clickThumb = (e: MouseEvent<HTMLButtonElement>, i: number) => {
    e.currentTarget.focus({ preventScroll: true }); // WebKit doesn't focus a clicked button by itself
    if (e.shiftKey) {
      const a = Math.min(anchor.current, n - 1);
      const lo = Math.min(a, i);
      const hi = Math.max(a, i);
      pick(Array.from({ length: hi - lo + 1 }, (_, k) => lo + k), i);
    } else if (e.metaKey || e.ctrlKey) {
      anchor.current = i;
      const next = chosen.includes(i) ? chosen.filter((x) => x !== i) : [...chosen, i];
      if (!next.length) return;
      pick(next, next.includes(i) ? i : next[next.length - 1]);
    } else {
      anchor.current = i;
      pick([i], i);
    }
  };

  /** puts the slides in this order (old indices), one undo step */
  const reorder = (order: number[]) => {
    const now = slides.map((_, i) => i);
    if (order.every((o, k) => o === now[k])) return;
    act(() =>
      deck.batch(() => {
        for (let pos = 0; pos < order.length; pos++) {
          const j = now.indexOf(order[pos]);
          if (j === pos) continue;
          deck.moveSlide(j, pos);
          now.splice(pos, 0, ...now.splice(j, 1));
        }
      }),
    );
  };
  /** moves the picked slides to sit before position `to` (0..n, in today's numbering) */
  const moveTo = (to: number) => {
    const rest = slides.map((_, i) => i).filter((i) => !chosen.includes(i));
    const at = rest.filter((i) => i < to).length;
    const order = [...rest.slice(0, at), ...chosen, ...rest.slice(at)];
    reorder(order);
    const moved = chosen.map((_, k) => at + k);
    pick(moved, moved[chosen.indexOf(Math.min(cur, n - 1))] ?? moved[0], true);
  };
  const moveSlide = (d: number) => {
    if (d < 0 ? chosen[0] <= 0 : chosen[chosen.length - 1] >= n - 1) return;
    moveTo(d < 0 ? chosen[0] - 1 : chosen[chosen.length - 1] + 2);
  };
  const duplicate = () => {
    // each copy lands right after its slide; the copies become the picked ones
    act(() =>
      deck.batch(() => {
        for (const i of [...chosen].reverse()) deck.duplicateSlide(i);
      }),
    );
    const copies = chosen.map((i, k) => i + k + 1);
    pick(copies, copies[copies.length - 1], true);
  };
  const addBlank = (after = chosen[chosen.length - 1]) => {
    const at = act(() => deck.duplicateSlide(after, true));
    if (typeof at === "number") pick([at], at, true);
  };
  const remove = () => {
    if (!n) return;
    // all of them: a blank slide stays (a deck needs one), as PowerPoint leaves an empty one
    const all = chosen.length >= n;
    act(() =>
      deck.batch(() => {
        if (all) deck.duplicateSlide(n - 1, true);
        for (const i of [...chosen].reverse()) deck.deleteSlide(i);
      }),
    );
    const next = all ? 0 : Math.min(chosen[0], n - chosen.length - 1);
    pick([next], next, true);
  };

  /** list keys, read through the board's key map (same keys, 한글 자판 too); the rest go on to the board */
  const onListKey = (e: ReactKeyboardEvent) => {
    if (e.target instanceof HTMLInputElement) return;
    const a = actionFor(e.nativeEvent, getKeyStyle(), true);
    if (!a) return;
    if (a.do === "delete") remove();
    else if (a.do === "duplicate") duplicate();
    else if (a.do === "selectAll") pick(slides.map((_, i) => i), cur);
    else if (a.do === "nudge" && a.dy && !a.dx) {
      if (e.altKey) moveSlide(a.dy);
      else {
        const i = Math.max(0, Math.min(n - 1, cur + a.dy));
        anchor.current = i;
        pick([i], i, true);
      }
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  // ── right-click menu ──
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  useEffect(() => {
    if (!menu) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent && e.key !== "Escape") return;
      if (e.target instanceof Node && menuRef.current?.contains(e.target) && e.type !== "keydown") return;
      setMenu(null);
    };
    window.addEventListener("pointerdown", close, true);
    window.addEventListener("keydown", close, true);
    window.addEventListener("blur", close);
    return () => {
      window.removeEventListener("pointerdown", close, true);
      window.removeEventListener("keydown", close, true);
      window.removeEventListener("blur", close);
    };
  }, [menu]);
  const menuRef = useRef<HTMLDivElement>(null);
  const openMenu = (e: MouseEvent<HTMLButtonElement>, i: number) => {
    e.preventDefault();
    e.currentTarget.focus({ preventScroll: true });
    if (!chosen.includes(i)) {
      anchor.current = i;
      pick([i], i);
    }
    setMenu({ x: Math.min(e.clientX, window.innerWidth - 168), y: Math.min(e.clientY, window.innerHeight - 200) });
  };
  const many = chosen.length > 1 ? ` ${chosen.length}장` : "";
  const menuItems: { label: string; run(): void; off?: boolean }[] = [
    { label: "새 슬라이드", run: () => addBlank() },
    { label: `복제${many}`, run: duplicate },
    { label: `지우기${many}`, run: remove },
    { label: "위로", run: () => moveSlide(-1), off: chosen[0] <= 0 },
    { label: "아래로", run: () => moveSlide(1), off: chosen[chosen.length - 1] >= n - 1 },
    ...(onPolish ? [{ label: `이 장 다듬어 줘${many}`, run: () => onPolish(chosen) }] : []),
  ];

  // ── drag to reorder ──
  const [drop, setDrop] = useState<number | null>(null);
  const dragging = useRef(false);
  const dropAt = (e: DragEvent, i: number) => {
    const r = e.currentTarget.getBoundingClientRect();
    return e.clientY < r.top + r.height / 2 ? i : i + 1;
  };

  return (
    <div className="flex flex-col gap-4 p-3 text-[12px] text-[var(--text)]">
      <section className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <h3 className="font-semibold">슬라이드</h3>
          <div className="flex gap-0.5">
            <IconBtn label="위로" title="슬라이드를 앞으로 (⌥↑)" disabled={chosen[0] <= 0} onClick={() => moveSlide(-1)}>↑</IconBtn>
            <IconBtn label="아래로" title="슬라이드를 뒤로 (⌥↓)" disabled={chosen[chosen.length - 1] >= n - 1} onClick={() => moveSlide(1)}>↓</IconBtn>
            <IconBtn label="복제" title="고른 슬라이드 복제 (⌘D)" disabled={!n} onClick={duplicate}>⧉</IconBtn>
            <IconBtn label="빈 슬라이드" title="빈 슬라이드 추가 (바로 뒤)" disabled={!n} onClick={() => addBlank()}>＋</IconBtn>
            <IconBtn label="삭제" title={n <= 1 ? "이 슬라이드 비우기 (마지막 한 장은 빈 장으로 남아요)" : "고른 슬라이드 지우기 (Delete)"} disabled={!n} onClick={remove}>✕</IconBtn>
          </div>
        </div>
        {msg && <p className="text-[11px] text-[var(--block-ink)]">{msg}</p>}
        {chosen.length > 1 && <p className="text-[11px] text-[var(--done)]">{chosen.length}장 골랐어요 · Delete 지우기 · ⌘D 복제 · 끌어서 옮기기</p>}
        <ol
          ref={listRef}
          className="flex min-w-0 flex-col gap-2"
          aria-label="슬라이드 목록"
          onKeyDown={onListKey}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrop(null);
          }}
        >
          {slides.map((s, i) => {
            const k = thumbW / s.width;
            const on = chosen.includes(i);
            return (
              <li key={i} className="relative">
                {drop === i && <DropBar top />}
                {drop === i + 1 && i === n - 1 && <DropBar />}
                <button
                  type="button"
                  data-slide-thumb={i}
                  aria-pressed={on}
                  draggable
                  onClick={(e) => clickThumb(e, i)}
                  onContextMenu={(e) => openMenu(e, i)}
                  onDragStart={(e) => {
                    if (!on) {
                      anchor.current = i;
                      pick([i], i);
                    }
                    dragging.current = true;
                    e.dataTransfer.effectAllowed = "move";
                    e.dataTransfer.setData("text/x-prism-slide", String(i));
                  }}
                  onDragEnd={() => {
                    dragging.current = false;
                    setDrop(null);
                  }}
                  onDragOver={(e) => {
                    if (!dragging.current) return;
                    e.preventDefault();
                    e.dataTransfer.dropEffect = "move";
                    const at = dropAt(e, i);
                    if (at !== drop) setDrop(at);
                  }}
                  onDrop={(e) => {
                    if (!dragging.current) return;
                    e.preventDefault();
                    dragging.current = false;
                    setDrop(null);
                    moveTo(dropAt(e, i));
                  }}
                  className={`flex w-full flex-col gap-1 rounded-md p-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-[var(--navy)] ${i === cur ? "bg-[var(--chip)]" : on ? "bg-[var(--chip)]/60" : "hover:bg-[var(--chip)]"} ${flash.includes(i) ? "ring-2 ring-[var(--amber)]" : ""}`}
                >
                  <span className="flex items-center justify-between gap-1 text-[11px] text-[var(--done)]">
                    {i + 1}
                    {owners[i] && (
                      <span className="rounded-full bg-[var(--amber)] px-1.5 text-[10.5px] font-semibold text-[#2B2520]" aria-label={`${owners[i]}이 작업 중`}>
                        {owners[i]} 작업
                      </span>
                    )}
                  </span>
                  <span
                    className="relative block overflow-hidden bg-white shadow-sm"
                    style={{ width: thumbW, height: s.height * k, boxShadow: on ? "0 0 0 2px var(--navy)" : undefined }}
                  >
                    <SlideView slide={s} scale={k} />
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
        {menu && (
          <div
            ref={menuRef}
            role="menu"
            aria-label="슬라이드 메뉴"
            className="fixed z-50 flex w-40 flex-col rounded-xl p-1 text-[12.5px]"
            style={{ left: menu.x, top: menu.y, background: "var(--bg1)", backdropFilter: "blur(16px)", border: "1px solid var(--glass-border)", boxShadow: "var(--shadow)", color: "var(--text)" }}
          >
            {menuItems.map((m) => (
              <button
                key={m.label}
                type="button"
                role="menuitem"
                disabled={m.off}
                onClick={() => {
                  setMenu(null);
                  m.run();
                }}
                className="rounded-md px-2 py-1.5 text-left hover:bg-[var(--chip)] disabled:opacity-35"
              >
                {m.label}
              </button>
            ))}
          </div>
        )}
      </section>

      <section className="flex flex-col gap-1">
        <h3 className="font-semibold">요소</h3>
        {slide ? (
          <ElementList slide={slide.shapes} sel={sel} onSelect={onSelect} onRename={(id, name) => act(() => deck.setName(cur, id, name))} />
        ) : (
          <p className="text-[var(--done)]">슬라이드가 없어요</p>
        )}
      </section>
    </div>
  );
}

function ElementList({
  slide,
  sel,
  onSelect,
  onRename,
}: {
  slide: Shape[];
  sel: number[];
  onSelect(ids: number[]): void;
  onRename(id: number, name: string): void;
}) {
  // front first, as the canvas stacks them
  const top = [...slide].reverse();
  if (!top.length) return <p className="text-[var(--done)]">요소가 없어요</p>;
  return (
    <ul className="flex flex-col">
      {top.map((s) => (
        <Row key={s.id} shape={s} topId={s.id} depth={0} sel={sel} onSelect={onSelect} onRename={onRename} />
      ))}
    </ul>
  );
}

/** one element; children of a group select their top-level group (the canvas only edits those) */
function Row({
  shape: s,
  topId,
  depth,
  sel,
  onSelect,
  onRename,
}: {
  shape: Shape;
  topId: number;
  depth: number;
  sel: number[];
  onSelect(ids: number[]): void;
  onRename(id: number, name: string): void;
}) {
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(s.name);
  const isGroup = s.kind === "group" && s.children.length > 0;
  const selected = sel.includes(topId);
  const top = depth === 0;

  const pick = (e: MouseEvent) => {
    if (e.shiftKey) onSelect(sel.includes(topId) ? sel.filter((x) => x !== topId) : [...sel, topId]);
    else onSelect([topId]);
  };
  const commit = () => {
    setEditing(false);
    const name = draft.trim();
    if (name && name !== s.name) onRename(s.id, name);
  };

  return (
    <li>
      <div
        className={`flex items-center gap-1 rounded-md py-1 pr-1 ${selected ? "bg-[var(--navy)] text-[var(--me-fg)]" : "hover:bg-[var(--chip)]"}`}
        style={{ paddingLeft: 4 + depth * 14 }}
        onClick={pick}
        onDoubleClick={(e) => {
          if (!top) return;
          e.stopPropagation();
          setDraft(s.name);
          setEditing(true);
        }}
      >
        {isGroup ? (
          <button
            type="button"
            aria-label={open ? "접기" : "펼치기"}
            className="w-4 shrink-0 text-center opacity-70"
            onClick={(e) => {
              e.stopPropagation();
              setOpen(!open);
            }}
          >
            {open ? "▾" : "▸"}
          </button>
        ) : (
          <span className="w-4 shrink-0" />
        )}
        <span className="w-4 shrink-0 text-center text-[10px] opacity-60">{KIND_ICON[s.kind]}</span>
        {editing ? (
          <input
            autoFocus
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onClick={(e) => e.stopPropagation()}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === "Enter") commit();
              if (e.key === "Escape") setEditing(false);
              e.stopPropagation();
            }}
            className="min-w-0 flex-1 rounded border border-[var(--line)] bg-white px-1 text-[12px] text-[var(--text)]"
          />
        ) : (
          <span className="min-w-0 flex-1 truncate">{shapeLabel(s)}</span>
        )}
      </div>
      {isGroup && open && (
        <ul>
          {[...s.children].reverse().map((c) => (
            <Row key={c.id} shape={c} topId={topId} depth={depth + 1} sel={sel} onSelect={onSelect} onRename={onRename} />
          ))}
        </ul>
      )}
    </li>
  );
}

const KIND_ICON: Record<Shape["kind"], string> = {
  text: "T",
  shape: "◻",
  pic: "▣",
  line: "╱",
  group: "▤",
  table: "▦",
  chart: "◔",
  other: "•",
};

/** where a dragged slide will land */
function DropBar({ top = false }: { top?: boolean }) {
  return <span className={`pointer-events-none absolute right-0 left-0 z-10 h-0.5 rounded bg-[var(--navy)] ${top ? "-top-1.5" : "-bottom-1.5"}`} />;
}

function IconBtn({ label, title, disabled, onClick, children }: { label: string; title: string; disabled?: boolean; onClick(): void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={title}
      disabled={disabled}
      onClick={onClick}
      className="grid size-6 place-items-center rounded-md text-[12px] hover:bg-[var(--chip)] disabled:opacity-35"
    >
      {children}
    </button>
  );
}
