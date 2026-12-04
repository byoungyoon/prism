// One slide drawn from the model: shapes as absolutely placed boxes (CSS px = EMU × scale). Text
// uses the deck's fonts first and then Korean-capable fallbacks, so 한글 never turns into boxes.
import { memo } from "react";
import { EMU_PT, FALLBACK_FONTS, placeholderLabel, type Box, type Shape, type Slide } from "./model";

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
    const lw = Math.max(1, k(s.line?.width ?? 12700));
    return (
      <svg {...data} style={{ ...base, overflow: "visible" }} width={w} height={h}>
        <line x1={0} y1={0} x2={w} y2={h} stroke={s.line?.color ?? "#000"} strokeWidth={lw} />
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
  const radius = s.geom === "ellipse" ? "50%" : s.geom === "roundRect" ? Math.min(k(b.w), k(b.h)) * 0.1667 : 0;
  const clip = TRIANGLE[s.geom];
  const empty = !s.text.trim();
  const ph = placeholderLabel(s.placeholder);
  return (
    <div
      {...data}
      style={{
        ...base,
        background: clip ? undefined : s.fill ?? undefined,
        borderRadius: radius,
        boxShadow: s.line && !clip ? `inset 0 0 0 ${Math.max(1, k(s.line.width))}px ${s.line.color}` : undefined,
      }}
    >
      {clip && s.fill && <div className="absolute inset-0" style={{ background: s.fill, clipPath: clip }} />}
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

/** clip-path polygons for the preset shapes CSS has no border for (also used by the PDF renderer) */
export const TRIANGLE: Record<string, string> = {
  triangle: "polygon(50% 0, 100% 100%, 0 100%)",
  rtTriangle: "polygon(0 0, 100% 100%, 0 100%)",
  diamond: "polygon(50% 0, 100% 50%, 50% 100%, 0 50%)",
  rightArrow: "polygon(0 25%, 60% 25%, 60% 0, 100% 50%, 60% 100%, 60% 75%, 0 75%)",
  leftArrow: "polygon(100% 25%, 40% 25%, 40% 0, 0 50%, 40% 100%, 40% 75%, 100% 75%)",
  pentagon: "polygon(0 0, 80% 0, 100% 50%, 80% 100%, 0 100%)",
  chevron: "polygon(0 0, 75% 0, 100% 50%, 75% 100%, 0 100%, 25% 50%)",
  hexagon: "polygon(25% 0, 75% 0, 100% 50%, 75% 100%, 25% 100%, 0 50%)",
};

function Label({ text }: { text: string }) {
  return <span className="absolute inset-0 flex items-center justify-center text-[11px] text-[#6b7480]">{text}</span>;
}
