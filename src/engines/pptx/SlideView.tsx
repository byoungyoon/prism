// One slide drawn from the model: shapes as absolutely placed boxes (CSS px = EMU × scale). Text
// uses the deck's fonts first and then Korean-capable fallbacks, so 한글 never turns into boxes.
import { memo } from "react";
import { EMU_PT, FALLBACK_FONTS, placeholderLabel, type Box, type Shape, type Slide } from "./model";
import { isPlainGeom } from "./presetShapes";
import { PresetSvg } from "./ShapeGallery";
import { arrowHead, dashArray, shadowOffset } from "./shapeStyle";
import { toSvgPath } from "./presetShapes";
import { TableView } from "./TablePanel";

interface Props {
  slide: Slide;
  /** px per EMU */
  scale: number;
  /** boxes overriding the model while a drag is running (id → box) */
  ghost?: Map<number, Box> | null;
  /** a shape being edited in place: its text is hidden under the editor */
  editing?: number | null;
  /** the work-area layer (작업대): only the shapes, unclipped and without the slide's background */
  bare?: boolean;
}

export const SlideView = memo(function SlideView({ slide, scale, ghost, editing, bare }: Props) {
  return (
    <div
      className={bare ? "absolute inset-0" : "absolute inset-0 overflow-hidden"}
      style={
        bare
          ? undefined
          : {
              background: slide.background,
              backgroundImage: slide.backgroundImage ? `url("${slide.backgroundImage}")` : undefined,
              backgroundSize: "100% 100%",
            }
      }
    >
      {slide.shapes.map((s) => (
        <ShapeView key={s.id} shape={s} scale={scale} slideIndex={slide.index} ghost={ghost?.get(s.id)} hideText={editing === s.id} top={!bare} />
      ))}
    </div>
  );
});

function ShapeView({ shape: s, scale, slideIndex, ghost, hideText, top }: { shape: Shape; scale: number; slideIndex: number; ghost?: Box; hideText?: boolean; top?: boolean }) {
  // a moved group: its members follow the group's box
  const b = ghost ?? s;
  const k = (n: number) => n * scale;
  const tf = [s.rot ? `rotate(${s.rot}deg)` : "", s.flipH ? "scaleX(-1)" : "", s.flipV ? "scaleY(-1)" : ""].join(" ").trim();
  const base: React.CSSProperties = {
    position: "absolute",
    left: k(b.x),
    top: k(b.y),
    width: Math.max(1, k(b.w)),
    height: Math.max(1, k(b.h)),
    transform: tf || undefined,
    filter: cssShadow(s, k),
  };
  const data = top ? { "data-shape": `${slideIndex}:${s.id}` } : {};

  if (s.kind === "group") {
    const sx = s.w ? b.w / s.w : 1;
    const sy = s.h ? b.h / s.h : 1;
    return (
      <div {...data} style={{ ...base, transform: undefined }}>
        {s.children.map((c) => (
          <ShapeView
            key={c.id}
            shape={{ ...c, x: (c.x - s.x) * sx, y: (c.y - s.y) * sy, w: c.w * sx, h: c.h * sy }}
            scale={scale}
            slideIndex={slideIndex}
          />
        ))}
      </div>
    );
  }

  if (s.kind === "line") {
    const w = Math.max(1, k(b.w));
    const h = Math.max(1, k(b.h));
    return (
      <svg {...data} style={{ ...base, overflow: "visible" }} width={w} height={h}>
        <LineSvg line={s.line} w={k(b.w)} h={k(b.h)} k={k} />
      </svg>
    );
  }

  if (s.kind === "pic") {
    return (
      <div {...data} style={{ ...base, background: s.image ? undefined : "repeating-linear-gradient(45deg,#eee 0 8px,#f7f7f7 8px 16px)" }}>
        {s.image ? <img src={s.image} alt={s.name} draggable={false} className="block size-full select-none" style={{ objectFit: "fill" }} /> : <Label text="그림" />}
      </div>
    );
  }

  if (s.kind === "table" && s.tableInfo) {
    return (
      <div {...data} style={{ ...base, overflow: "visible" }}>
        <TableView info={s.tableInfo} scale={scale} box={b} own={s} />
      </div>
    );
  }

  if (s.kind === "table" && s.table) {
    const fs = Math.max(6, k(12 * EMU_PT));
    return (
      <div {...data} style={{ ...base, overflow: "hidden" }}>
        <table className="size-full border-collapse" style={{ fontSize: fs, fontFamily: FALLBACK_FONTS, tableLayout: "fixed" }}>
          <tbody>
            {s.table.map((row, i) => (
              <tr key={i}>
                {row.map((cell, j) => (
                  <td key={j} style={{ border: "1px solid #9aa4b2", padding: "0.2em 0.4em", background: i === 0 ? "#dfe6ef" : "#fff", whiteSpace: "pre-wrap", verticalAlign: "top" }}>
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  if (s.kind === "chart" || s.kind === "other") {
    return (
      <div {...data} style={{ ...base, border: "1px dashed #9aa4b2", background: "rgba(154,164,178,0.12)" }}>
        <Label text={s.kind === "chart" ? "차트" : s.name || "요소"} />
      </div>
    );
  }

  // text and shapes
  const radius = s.geom === "ellipse" ? "50%" : 0;
  // preset shapes other than plain boxes and ellipses: their outline as an SVG (presetShapes)
  const preset = s.geom !== "ellipse" && !isPlainGeom(s.geom);
  // a dashed border on a plain box: drawn as SVG (a CSS inset shadow can't dash)
  const dashed = !preset && !!s.line && (s.line.dash ?? "solid") !== "solid";
  const empty = !s.text.trim();
  const ph = placeholderLabel(s.placeholder);
  return (
    <div
      {...data}
      style={{
        ...base,
        background: preset ? undefined : s.fill ?? undefined,
        borderRadius: radius,
        boxShadow: s.line && !preset && !dashed ? `inset 0 0 0 ${Math.max(1, k(s.line.width))}px ${s.line.color}` : undefined,
      }}
    >
      {preset && (
        <PresetSvg
          geom={s.geom}
          adj={s.adj}
          w={Math.max(1, k(b.w))}
          h={Math.max(1, k(b.h))}
          fill={s.fill}
          line={s.line?.color ?? null}
          lineWidth={s.line ? Math.max(1, k(s.line.width)) : 0}
          dash={s.line ? dashArray(s.line.dash, Math.max(1, k(s.line.width))) : undefined}
        />
      )}
      {dashed && s.line && <DashedBorder line={s.line} ellipse={s.geom === "ellipse"} w={Math.max(1, k(b.w))} h={Math.max(1, k(b.h))} k={k} />}
      <div
        className="absolute inset-0 flex flex-col"
        style={{
          padding: `${k(s.inset[1])}px ${k(s.inset[2])}px ${k(s.inset[3])}px ${k(s.inset[0])}px`,
          justifyContent: s.anchor === "ctr" ? "center" : s.anchor === "b" ? "flex-end" : "flex-start",
          visibility: hideText ? "hidden" : undefined,
          writingMode: s.vertical ? "vertical-rl" : undefined,
        }}
      >
        {empty && ph ? (
          <span style={{ color: "#9aa4b2", fontSize: Math.max(6, k(14 * EMU_PT)), fontFamily: FALLBACK_FONTS }}>{ph} 입력</span>
        ) : (
          s.paras.map((p, i) => (
            <div
              key={i}
              style={{
                textAlign: p.align === "ctr" ? "center" : p.align === "r" ? "right" : p.align === "just" ? "justify" : "left",
                paddingLeft: p.level ? k(p.level * 457200) : undefined,
                lineHeight: p.lineSpacingPt ? `${Math.max(1, k(p.lineSpacingPt * EMU_PT))}px` : 1.2 * (p.lineSpacing || 1),
                whiteSpace: "pre-wrap",
                wordBreak: "keep-all",
                overflowWrap: "anywhere",
                minHeight: p.lineSpacingPt ? k(p.lineSpacingPt * EMU_PT) : k((p.runs[0]?.size ?? 18) * EMU_PT) * 1.2 * (p.lineSpacing || 1),
              }}
            >
              {p.bullet && p.runs.some((r) => r.text) && <span style={{ fontSize: k((p.runs[0]?.size ?? 18) * EMU_PT), color: p.runs[0]?.color }}>{p.bullet} </span>}
              {p.runs.map((r, j) => (
                <span
                  key={j}
                  style={{
                    fontSize: Math.max(1, k(r.size * EMU_PT)),
                    color: r.color,
                    fontWeight: r.bold ? 700 : 400,
                    fontStyle: r.italic ? "italic" : undefined,
                    textDecoration: [r.underline && "underline", r.strike && "line-through"].filter(Boolean).join(" ") || undefined,
                    fontFamily: r.font,
                  }}
                >
                  {r.text}
                </span>
              ))}
            </div>
          ))
        )}
      </div>
    </div>
  );
}

function Label({ text }: { text: string }) {
  return <span className="absolute inset-0 flex items-center justify-center text-[11px] text-[#6b7480]">{text}</span>;
}

/** the shape's outer shadow as a CSS drop-shadow (follows the painted outline) */
function cssShadow(s: Shape, k: (n: number) => number): string | undefined {
  if (!s.shadow) return undefined;
  const { dx, dy } = shadowOffset(s.shadow);
  // a CSS filter turns with the box, PowerPoint's shadow doesn't (rotWithShape="0"): undo the turn
  const a = (-(s.rot || 0) * Math.PI) / 180;
  let x = dx * Math.cos(a) - dy * Math.sin(a);
  let y = dx * Math.sin(a) + dy * Math.cos(a);
  if (s.flipH) x = -x;
  if (s.flipV) y = -y;
  return `drop-shadow(${k(x)}px ${k(y)}px ${k(s.shadow.blur) / 2}px ${s.shadow.color})`;
}

/** a straight line with its dash and arrow ends (shapeStyle) */
function LineSvg({ line, w, h, k }: { line: Shape["line"]; w: number; h: number; k: (n: number) => number }) {
  if (!line) return <line x1={0} y1={0} x2={w} y2={h} stroke="transparent" strokeWidth={6} />;
  const lw = Math.max(1, k(line.width));
  const ang = Math.atan2(h, w);
  const len = Math.hypot(w, h) || 1;
  const head = arrowHead(line.head ?? "none", 0, 0, ang + Math.PI, lw);
  const tail = arrowHead(line.tail ?? "none", w, h, ang, lw);
  const a = Math.min(len / 2, head?.back ?? 0);
  const b = Math.min(len / 2, tail?.back ?? 0);
  const dash = dashArray(line.dash, lw);
  return (
    <>
      <line
        x1={(w * a) / len}
        y1={(h * a) / len}
        x2={w - (w * b) / len}
        y2={h - (h * b) / len}
        stroke={line.color}
        strokeWidth={lw}
        strokeDasharray={dash.length ? dash.join(" ") : undefined}
      />
      {[head, tail].map((end, i) =>
        end ? (
          <path
            key={i}
            d={toSvgPath(end.cmds)}
            fill={end.filled ? line.color : "none"}
            stroke={end.filled ? "none" : line.color}
            strokeWidth={end.filled ? undefined : lw}
          />
        ) : null,
      )}
    </>
  );
}

/** a dashed border inside a plain box or ellipse */
function DashedBorder({ line, ellipse, w, h, k }: { line: NonNullable<Shape["line"]>; ellipse: boolean; w: number; h: number; k: (n: number) => number }) {
  const lw = Math.max(1, k(line.width));
  const common = { fill: "none", stroke: line.color, strokeWidth: lw, strokeDasharray: dashArray(line.dash, lw).join(" ") };
  return (
    <svg className="pointer-events-none absolute top-0 left-0" width={w} height={h} aria-hidden="true">
      {ellipse ? (
        <ellipse cx={w / 2} cy={h / 2} rx={Math.max(0, (w - lw) / 2)} ry={Math.max(0, (h - lw) / 2)} {...common} />
      ) : (
        <rect x={lw / 2} y={lw / 2} width={Math.max(0, w - lw)} height={Math.max(0, h - lw)} {...common} />
      )}
    </svg>
  );
}
