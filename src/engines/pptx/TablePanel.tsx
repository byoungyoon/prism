// Tables on the board: the table drawn as a canvas (tableDraw, so the board, the thumbnails and the PDF
// look the same), the in-place cell editor (double-click a cell; Tab / Shift+Tab move between cells,
// Tab in the last cell adds a row), and the right-panel buttons that add and delete rows and columns
// at the cell last edited.
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { FALLBACK_FONTS, type Box, type Deck, type Shape } from "./model";
import { cellAt, cellRect, drawTable, tableGeom } from "./tableDraw";
import { deleteCol, deleteRow, insertCol, insertRow, nextCell, setCellText, type TableInfo } from "./tableEdit";

// ── the cell the table buttons act on (the one last edited or clicked) ─────────────────────────────

export interface TableCursor {
  slide: number;
  id: number;
  r: number;
  c: number;
}
let cursor: TableCursor | null = null;
const listeners = new Set<() => void>();
export const tableCursor = {
  get: () => cursor,
  set(next: TableCursor | null) {
    cursor = next;
    listeners.forEach((l) => l());
  },
  subscribe(l: () => void) {
    listeners.add(l);
    return () => void listeners.delete(l);
  },
};

/** the cell under a point (slide EMU) of a table shape */
export function tableCellAt(s: Shape, x: number, y: number): { r: number; c: number } | null {
  if (!s.tableInfo) return null;
  const k = (n: number) => n;
  return cellAt(s.tableInfo, tableGeom(s.tableInfo, k), x - s.x, y - s.y);
}

// ── drawing on the board ─────────────────────────────

/** a table as a canvas filling its (positioned) parent; `scale` is px per EMU */
export function TableView({ info, scale, box, own }: { info: TableInfo; scale: number; box: Box; own: Box }) {
  const cv = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 1, h: 1 });
  useEffect(() => {
    const el = cv.current;
    const ctx = el?.getContext("2d");
    if (!el || !ctx) return;
    // drawn sharper than the screen needs, so zooming in on the board stays readable
    const k0 = (n: number) => n * scale;
    const g0 = tableGeom(info, k0, ctx);
    const w0 = g0.x[g0.x.length - 1] + g0.w[g0.w.length - 1];
    const h0 = g0.y[g0.y.length - 1] + g0.h[g0.h.length - 1];
    const res = Math.max(1, Math.min(4 * (window.devicePixelRatio || 1), 4096 / Math.max(1, w0), 4096 / Math.max(1, h0)));
    el.width = Math.max(1, Math.ceil(w0 * res));
    el.height = Math.max(1, Math.ceil(h0 * res));
    ctx.setTransform(res, 0, 0, res, 0, 0);
    ctx.clearRect(0, 0, w0, h0);
    drawTable(ctx, info, k0);
    setSize({ w: w0, h: h0 });
  }, [info, scale]);
  // while a resize drag runs, the drawing stretches with the box
  const sx = own.w ? box.w / own.w : 1;
  const sy = own.h ? box.h / own.h : 1;
  return <canvas ref={cv} className="pointer-events-none absolute top-0 left-0" style={{ width: size.w * sx, height: size.h * sy }} aria-hidden="true" />;
}

// ── editing a cell ─────────────────────────────

/**
 * a text box over one cell. Enter makes a new line (as in PowerPoint), Tab / Shift+Tab save and go to
 * the next / previous cell (Tab in the last one adds a row), Escape or a click elsewhere saves and ends.
 * `table` is the table's screen rectangle; `k` px per EMU on screen.
 */
export function TableCellEditor({
  deck,
  slide,
  shape,
  r,
  c,
  table,
  k,
  onMove,
  onDone,
}: {
  deck: Deck;
  slide: number;
  shape: Shape;
  r: number;
  c: number;
  table: Box;
  k: number;
  onMove(r: number, c: number): void;
  onDone(): void;
}) {
  const info = shape.tableInfo!;
  const cell = info.cells[r]?.[c];
  const [v, setV] = useState(cell?.text ?? "");
  const finished = useRef(false);
  const ta = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    tableCursor.set({ slide, id: shape.id, r, c });
    const el = ta.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(0, el.value.length);
  }, [slide, shape.id, r, c]);
  if (!cell) return null;
  const save = () => {
    if (finished.current) return;
    finished.current = true;
    if (v !== cell.text) setCellText(deck, slide, shape.id, r, c, v);
  };
  const g = tableGeom(info, (n) => n * k);
  const rect = cellRect(info, g, r, c);
  const px = Math.max(8, cell.size * 12700 * k);
  return (
    <textarea
      ref={ta}
      aria-label={`표 칸 ${r + 1}행 ${c + 1}열`}
      value={v}
      spellCheck={false}
      onChange={(e) => setV(e.target.value)}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Tab") {
          e.preventDefault();
          save();
          let next = nextCell(info, r, c, e.shiftKey);
          if (!next && !e.shiftKey) {
            // past the last cell: a new row, as PowerPoint does
            insertRow(deck, slide, shape.id, info.rows.length - 1, true);
            next = { r: info.rows.length, c: 0 };
          }
          if (next) onMove(next.r, next.c);
          else onDone();
        } else if (e.key === "Escape" || ((e.metaKey || e.ctrlKey) && e.key === "Enter")) {
          e.preventDefault();
          save();
          onDone();
        }
      }}
      onBlur={() => {
        if (finished.current) return;
        save();
        onDone();
      }}
      className="pointer-events-auto absolute box-border resize-none border-0 bg-white/95 outline-none"
      style={{
        left: table.x + rect.x,
        top: table.y + rect.y,
        width: Math.max(rect.w, 40),
        height: Math.max(rect.h, px * 1.3),
        boxShadow: "0 0 0 2px var(--navy)",
        padding: `${cell.margin[1] * k}px ${cell.margin[2] * k}px ${cell.margin[3] * k}px ${cell.margin[0] * k}px`,
        fontSize: px,
        lineHeight: 1.2,
        fontWeight: cell.bold ? 700 : 400,
        fontFamily: FALLBACK_FONTS,
        color: "#2b2520",
        textAlign: cell.align === "ctr" ? "center" : cell.align === "r" ? "right" : "left",
        whiteSpace: "pre-wrap",
        wordBreak: "keep-all",
      }}
    />
  );
}

// ── the right panel ─────────────────────────────

const BTN = "rounded-md bg-[var(--chip)] px-2 py-1 text-left hover:opacity-80 disabled:opacity-35";

/** row and column buttons for a selected table; they act on the cell last edited (else the last row / column) */
export function TablePanel({ deck, cur, shape, onChange }: { deck: Deck; cur: number; shape: Shape; onChange(): void }) {
  const [msg, setMsg] = useState("");
  const at = useSyncExternalStore(tableCursor.subscribe, tableCursor.get);
  const info = shape.tableInfo;
  if (!info) return null;
  const R = info.rows.length;
  const C = info.cols.length;
  const mine = at && at.slide === cur && at.id === shape.id && at.r < R && at.c < C;
  const r = mine ? at.r : R - 1;
  const c = mine ? at.c : C - 1;
  const run = (fn: () => void, move?: { r: number; c: number }) => {
    try {
      fn();
      setMsg("");
      if (move) tableCursor.set({ slide: cur, id: shape.id, ...move });
      onChange();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "바꾸지 못했어요");
    }
  };
  return (
    <section className="flex flex-col gap-2" aria-label="표">
      <h4 className="text-[11px] font-semibold opacity-60">표</h4>
      <p className="text-[11px] opacity-70">
        {R}행 × {C}열 · 기준 칸: {r + 1}행 {c + 1}열{mine ? "" : " (칸을 더블클릭하면 바뀌어요)"}
      </p>
      <div className="grid grid-cols-3 gap-1">
        <button type="button" className={BTN} onClick={() => run(() => insertRow(deck, cur, shape.id, r, false), { r: r + 1, c })}>
          위에 행 추가
        </button>
        <button type="button" className={BTN} onClick={() => run(() => insertRow(deck, cur, shape.id, r, true), { r, c })}>
          아래에 행 추가
        </button>
        <button type="button" className={BTN} disabled={R <= 1} onClick={() => run(() => deleteRow(deck, cur, shape.id, r), { r: Math.max(0, Math.min(r, R - 2)), c })}>
          행 삭제
        </button>
        <button type="button" className={BTN} onClick={() => run(() => insertCol(deck, cur, shape.id, c, false), { r, c: c + 1 })}>
          왼쪽에 열
        </button>
        <button type="button" className={BTN} onClick={() => run(() => insertCol(deck, cur, shape.id, c, true), { r, c })}>
          오른쪽에 열
        </button>
        <button type="button" className={BTN} disabled={C <= 1} onClick={() => run(() => deleteCol(deck, cur, shape.id, c), { r, c: Math.max(0, Math.min(c, C - 2)) })}>
          열 삭제
        </button>
      </div>
      <p className="text-[10.5px] opacity-60">칸을 더블클릭해 글을 써요 · Tab 다음 칸 · ⇧Tab 이전 칸</p>
      {msg && <p className="text-[11px] text-[var(--block-ink)]">{msg}</p>}
    </section>
  );
}
