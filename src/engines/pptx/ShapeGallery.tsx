// The shape gallery (도형 모양): PowerPoint's preset shapes in groups as small icons drawn from
// presetShapes, a Korean name on hover. Picking one arms the board's draw tool ("shape:<prst>"),
// and a drag on a slide makes it, the same way the rectangle tool does. Also the SVG the board and
// the thumbnails draw a preset shape with, and the yellow adjust handle on a selected one.
import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { Shape } from "./model";
import { PRESET_GROUPS, presetGeometry, presetHandle, presetLabel, SHADE, toSvgPath, type Adj } from "./presetShapes";

/** a preset shape's outline as SVG, filling its (positioned) parent */
export function PresetSvg({
  geom,
  adj,
  w,
  h,
  fill,
  line,
  lineWidth,
  dash,
  style,
}: {
  geom: string;
  adj?: Adj;
  w: number;
  h: number;
  fill: string | null;
  line: string | null;
  lineWidth: number;
  /** stroke dash pattern in px (shapeStyle.dashArray) */
  dash?: number[];
  style?: CSSProperties;
}) {
  const paths = presetGeometry(geom, w, h, adj);
  return (
    <svg className="pointer-events-none absolute top-0 left-0" width={w} height={h} style={{ overflow: "visible", ...style }} aria-hidden="true">
      {paths.map((p, i) => {
        const d = toSvgPath(p.cmds);
        const filled = !!fill && p.fill !== "none";
        const shade = SHADE[p.fill];
        return (
          <g key={i}>
            {filled && <path d={d} fill={fill!} fillRule="evenodd" />}
            {filled && shade && <path d={d} fill={shade} fillRule="evenodd" />}
            {p.stroke && line && lineWidth > 0 && <path d={d} fill="none" stroke={line} strokeWidth={lineWidth} strokeLinejoin="round" strokeDasharray={dash?.length ? dash.join(" ") : undefined} />}
          </g>
        );
      })}
    </svg>
  );
}

/** a gallery icon */
function Icon({ prst }: { prst: string }) {
  const W = 22;
  const H = prst.startsWith("flowChart") || ["rect", "roundRect", "snip1Rect", "snip2SameRect", "round1Rect", "round2SameRect", "frame"].includes(prst) || prst.includes("Callout") || prst.includes("left") || prst.includes("right") || prst === "chevron" || prst === "homePlate" || prst === "notchedRightArrow" ? 15 : 22;
  return (
    <span className="relative block" style={{ width: W, height: H }}>
      <PresetSvg geom={prst} w={W} h={H} fill="rgba(var(--navy-rgb),0.16)" line="currentColor" lineWidth={1.2} />
    </span>
  );
}

/** the tool bar button that opens the gallery; `active` is the preset armed now (if any) */
export function ShapeGallery({ active, onPick }: { active: string | null; onPick(prst: string): void }) {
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
        title={active ? `도형 모양: ${presetLabel(active)}` : "도형 모양 고르기 (화살표·별·말풍선·순서도…)"}
        onClick={() => setOpen((o) => !o)}
        className={`flex items-center gap-1 rounded-md px-2 py-1 ${active ? "bg-[var(--navy)] text-[var(--me-fg)]" : "hover:bg-[var(--chip)]"}`}
      >
        {active && <Icon prst={active} />}
        모양 ▾
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="도형 모양"
          data-shape-gallery
          className="absolute top-full left-0 z-30 mt-1 w-[300px] rounded-xl p-2 text-[11.5px]"
          style={{ background: "var(--bg1)", backdropFilter: "blur(16px)", border: "1px solid var(--glass-border)", boxShadow: "var(--shadow)", color: "var(--text)" }}
        >
          {PRESET_GROUPS.map((g) => (
            <div key={g.key} className="mb-1.5 last:mb-0">
              <div className="px-1 pb-0.5 text-[10.5px] text-[var(--done)]">{g.label}</div>
              <div className="grid grid-cols-9 gap-0.5">
                {g.items.map((prst) => (
                  <button
                    key={prst}
                    type="button"
                    title={presetLabel(prst)}
                    aria-label={presetLabel(prst)}
                    aria-pressed={active === prst}
                    data-prst={prst}
                    onClick={() => {
                      setOpen(false);
                      onPick(prst);
                    }}
                    className={`flex h-[30px] items-center justify-center rounded-md ${active === prst ? "bg-[var(--navy)] text-[var(--me-fg)]" : "hover:bg-[var(--chip)]"}`}
                  >
                    <Icon prst={prst} />
                  </button>
                ))}
              </div>
            </div>
          ))}
          <div className="mt-1 px-1 text-[10.5px] text-[var(--done)]">고른 뒤 슬라이드에서 끌어 그려요 · 노란 점으로 모양을 조절해요</div>
        </div>
      )}
    </div>
  );
}

/**
 * the yellow handle of a selected preset shape (rounded corner, arrow head, callout tail…). `rect` is
 * the shape's unrotated box on screen (px, relative to the board). A drag previews the new outline and
 * on release hands the new adjust values to `onCommit`.
 */
export function AdjustHandle({ shape, rect, onCommit }: { shape: Shape; rect: { x: number; y: number; w: number; h: number }; onCommit(adj: Adj): void }) {
  const [drag, setDrag] = useState<Adj | null>(null);
  const W = rect.w;
  const H = rect.h;
  const adj = drag ?? shape.adj;
  const hd = presetHandle(shape.geom, W, H, adj);
  if (!hd || W < 8 || H < 8) return null;
  const rad = (shape.rot * Math.PI) / 180;
  const [cos, sin] = [Math.cos(rad), Math.sin(rad)];
  const fx = shape.flipH ? -1 : 1;
  const fy = shape.flipV ? -1 : 1;
  const toScreen = (px: number, py: number) => {
    const x = (px - W / 2) * fx;
    const y = (py - H / 2) * fy;
    return { x: rect.x + W / 2 + x * cos - y * sin, y: rect.y + H / 2 + x * sin + y * cos };
  };
  const toLocal = (sx: number, sy: number) => {
    const x = sx - rect.x - W / 2;
    const y = sy - rect.y - H / 2;
    return { x: (x * cos + y * sin) * fx + W / 2, y: (-x * sin + y * cos) * fy + H / 2 };
  };
  const at = toScreen(hd.x, hd.y);
  const tf = [shape.rot ? `rotate(${shape.rot}deg)` : "", shape.flipH ? "scaleX(-1)" : "", shape.flipV ? "scaleY(-1)" : ""].join(" ").trim();
  return (
    <>
      {drag && (
        <div className="pointer-events-none absolute" style={{ left: rect.x, top: rect.y, width: W, height: H, transform: tf || undefined }}>
          <svg className="absolute top-0 left-0" width={W} height={H} style={{ overflow: "visible" }}>
            {presetGeometry(shape.geom, W, H, drag).map((p, i) => (
              <path key={i} d={toSvgPath(p.cmds)} fill="none" stroke="var(--navy)" strokeWidth={1.2} strokeDasharray="4 3" />
            ))}
          </svg>
        </div>
      )}
      <div
        data-adjust-handle
        title="모양 조절"
        className="absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border"
        style={{ left: at.x, top: at.y, background: "#ffd43b", borderColor: "#8a6d00", cursor: "pointer" }}
        onPointerDown={(e) => {
          e.stopPropagation();
          if (e.button !== 0) return;
          const host = ((e.currentTarget as HTMLElement).offsetParent ?? document.body).getBoundingClientRect();
          const set = hd.set;
          const base = { ...(shape.adj ?? {}) };
          let last: Adj | null = null;
          const move = (ev: PointerEvent) => {
            const p = toLocal(ev.clientX - host.left, ev.clientY - host.top);
            last = { ...base, ...set(p.x, p.y) };
            setDrag(last);
          };
          const up = () => {
            window.removeEventListener("pointermove", move);
            window.removeEventListener("pointerup", up);
            setDrag(null);
            if (last) onCommit(last);
          };
          window.addEventListener("pointermove", move);
          window.addEventListener("pointerup", up);
        }}
      />
    </>
  );
}
