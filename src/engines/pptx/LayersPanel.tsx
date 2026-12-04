// Left column: the slide list (thumbnails, reorder/duplicate/add/delete) and the current slide's
// elements (top first, groups expandable, names editable). Selection is shared with the canvas.
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { SlideView } from "./SlideView";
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
}

export function LayersPanel({ deck, cur, sel, onPickSlide, onSelect, onChange, flash = [], owners = {} }: Props) {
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

  const moveSlide = (d: number) => {
    const to = cur + d;
    if (to < 0 || to >= slides.length) return;
    act(() => deck.moveSlide(cur, to));
    onPickSlide(to);
  };
  const duplicate = () => {
    const at = act(() => deck.duplicateSlide(cur));
    if (typeof at === "number") onPickSlide(at);
  };
  const addBlank = () => {
    const at = act(() => deck.duplicateSlide(cur, true));
    if (typeof at === "number") onPickSlide(at);
  };
  const remove = () => {
    if (slides.length <= 1) return;
    act(() => deck.deleteSlide(cur));
    onPickSlide(Math.min(cur, slides.length - 2));
  };

  return (
    <div className="flex flex-col gap-4 p-3 text-[12px] text-[var(--text)]">
      <section className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <h3 className="font-semibold">슬라이드</h3>
          <div className="flex gap-0.5">
            <IconBtn label="위로" title="슬라이드를 앞으로" disabled={cur <= 0} onClick={() => moveSlide(-1)}>↑</IconBtn>
            <IconBtn label="아래로" title="슬라이드를 뒤로" disabled={cur >= slides.length - 1} onClick={() => moveSlide(1)}>↓</IconBtn>
            <IconBtn label="복제" title="이 슬라이드 복제" onClick={duplicate}>⧉</IconBtn>
            <IconBtn label="빈 슬라이드" title="빈 슬라이드 추가 (바로 뒤)" onClick={addBlank}>＋</IconBtn>
            <IconBtn label="삭제" title="이 슬라이드 삭제" disabled={slides.length <= 1} onClick={remove}>✕</IconBtn>
          </div>
        </div>
        {msg && <p className="text-[11px] text-[var(--block-ink)]">{msg}</p>}
        <ol ref={listRef} className="flex min-w-0 flex-col gap-2">
          {slides.map((s, i) => {
            const k = thumbW / s.width;
            return (
              <li key={i}>
                <button
                  type="button"
                  onClick={() => onPickSlide(i)}
                  className={`flex w-full flex-col gap-1 rounded-md p-1.5 text-left ${i === cur ? "bg-[var(--chip)]" : "hover:bg-[var(--chip)]"} ${flash.includes(i) ? "ring-2 ring-[var(--amber)]" : ""}`}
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
                    style={{ width: thumbW, height: s.height * k }}
                  >
                    <SlideView slide={s} scale={k} />
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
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
