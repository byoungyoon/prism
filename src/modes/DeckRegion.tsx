// 미리보기 위에서 영역을 골라 총괄에게 시키기. '영역 지정'을 켜면 미리보기 위에 투명한 막이 깔리고,
// 슬라이드 위를 드래그한 사각형(테두리 표시)이 선택 영역이 된다. 그 자리에 작은 입력칸이 떠서
// "여기 글씨 크게"처럼 적어 보내면 총괄 채팅으로 [슬라이드 번호, 영역(슬라이드 기준 비율·EMU),
// 그 영역에 걸친 도형과 글] + 영역 그림이 함께 간다. Esc는 고른 영역을, 한 번 더 누르면 영역 지정을 끈다.
// 꺼져 있을 때는 막이 없어서 미리보기의 클릭·스크롤은 그대로다.
import { useEffect, useRef, useState, type RefObject } from "react";
import { api } from "../lib/api";
import { useApp } from "../store";
import { ATTACH_MARK } from "../components/LeadChat";
import { apiOf } from "../engines/deckcraft";
import { fromBase64 } from "../engines/bytes";

/** 1 pt = 12700 EMU (DeckCraft의 좌표·크기는 pt) */
const EMU_PER_PT = 12700;
/** 이보다 작은 드래그는 클릭으로 본다 (화면 px) */
const MIN_DRAG = 6;

type Rect = { x: number; y: number; w: number; h: number };

interface Shape {
  id: number;
  name?: string;
  kind?: string;
  box?: [number, number, number, number];
  text?: string;
  hidden?: boolean;
  table?: { cells?: string[][] };
  children?: Shape[];
}

/** 엔진 화면 안 슬라이드의 자리 (막 기준 px)와 슬라이드 크기(pt) */
interface Geometry {
  slide: Rect;
  /** 막 px → 엔진 point */
  ptPerPx: number;
  slideSize: [number, number];
  index: number;
}

const norm = (a: { x: number; y: number }, b: { x: number; y: number }): Rect => ({
  x: Math.min(a.x, b.x),
  y: Math.min(a.y, b.y),
  w: Math.abs(a.x - b.x),
  h: Math.abs(a.y - b.y),
});
const clip = (r: Rect, to: Rect): Rect => {
  const x = Math.max(r.x, to.x);
  const y = Math.max(r.y, to.y);
  return { x, y, w: Math.max(0, Math.min(r.x + r.w, to.x + to.w) - x), h: Math.max(0, Math.min(r.y + r.h, to.y + to.h) - y) };
};
const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const oneLine = (t: string, max = 120) => {
  const s = t.replace(/\s+/g, " ").trim();
  return s.length > max ? `${s.slice(0, max)}…` : s;
};

/** 슬라이드 기준 영역(pt)에 걸친 도형들 (그룹은 안쪽까지) */
function shapesIn(shapes: Shape[], area: Rect, out: Shape[] = []): Shape[] {
  for (const sh of shapes) {
    if (sh.hidden || !sh.box) continue;
    const [x, y, w, h] = sh.box;
    if (!overlaps(area, { x, y, w: Math.max(w, 0.01), h: Math.max(h, 0.01) })) continue;
    if (sh.children?.length) shapesIn(sh.children, area, out);
    else out.push(sh);
  }
  return out;
}

async function geometry(frame: Window, overlay: HTMLElement): Promise<Geometry | null> {
  const dc = apiOf(frame);
  if (!dc) return null;
  const ui = (await dc.uiInspect({})) as { window?: [number, number]; slideRect?: [number, number, number, number] | null };
  const doc = (await dc.docInspect({})) as { slideSize?: [number, number]; selection?: { slide?: number } };
  if (!ui.slideRect || !ui.window || !doc.slideSize) return null;
  const pxPerPt = overlay.clientWidth / ui.window[0];
  const [x, y, w, h] = ui.slideRect;
  return {
    slide: { x: x * pxPerPt, y: y * pxPerPt, w: w * pxPerPt, h: h * pxPerPt },
    ptPerPx: 1 / pxPerPt,
    slideSize: doc.slideSize,
    index: doc.selection?.slide ?? 0,
  };
}

/** 엔진 화면을 찍어 영역(막 px)만 잘라 낸 PNG */
async function cropShot(frame: Window, overlay: HTMLElement, r: Rect): Promise<Blob | null> {
  const dc = apiOf(frame);
  if (!dc) return null;
  const shot = (await dc.screenshot({})) as { png?: string; data?: string; width?: number };
  const b64 = shot.png ?? shot.data;
  if (!b64) return null;
  const img = await createImageBitmap(new Blob([fromBase64(b64) as BlobPart], { type: "image/png" }));
  const k = img.width / overlay.clientWidth;
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(r.w * k));
  canvas.height = Math.max(1, Math.round(r.h * k));
  canvas.getContext("2d")?.drawImage(img, r.x * k, r.y * k, r.w * k, r.h * k, 0, 0, canvas.width, canvas.height);
  img.close();
  return new Promise((res) => canvas.toBlob(res, "image/png"));
}

export function DeckRegion({ frame, on, onOff }: { frame: RefObject<HTMLIFrameElement | null>; on: boolean; onOff(): void }) {
  const pid = useApp((s) => s.projectId);
  const live = useApp((s) => {
    const lead = pid ? s.teams[pid]?.agents.find((a) => a.role === "lead") : undefined;
    return !!lead && lead.status !== "off";
  });
  const setError = useApp((s) => s.setError);
  const overlay = useRef<HTMLDivElement>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const [geo, setGeo] = useState<Geometry | null>(null);
  const [drag, setDrag] = useState<Rect | null>(null);
  const [picked, setPicked] = useState<Rect | null>(null);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);

  const clear = () => {
    start.current = null;
    setDrag(null);
    setPicked(null);
    setText("");
  };

  // 끌 때는 고른 것도 지운다
  useEffect(() => {
    if (!on) clear();
  }, [on]);

  // Esc: 고른 영역 → 영역 지정 끄기. 미리보기(iframe)에 초점이 있어도 받는다.
  useEffect(() => {
    if (!on) return;
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      if (start.current || picked) clear();
      else onOff();
    };
    const inner = frame.current?.contentWindow;
    window.addEventListener("keydown", esc);
    inner?.addEventListener("keydown", esc);
    return () => {
      window.removeEventListener("keydown", esc);
      inner?.removeEventListener("keydown", esc);
    };
  }, [on, picked, frame, onOff]);

  if (!on) return null;

  const at = (e: React.PointerEvent) => {
    const b = overlay.current!.getBoundingClientRect();
    return { x: e.clientX - b.left, y: e.clientY - b.top };
  };

  const down = async (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || sending) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = at(e);
    start.current = p;
    setPicked(null);
    setDrag({ ...p, w: 0, h: 0 });
    const w = frame.current?.contentWindow;
    if (w && overlay.current) setGeo(await geometry(w, overlay.current).catch(() => null));
  };
  const move = (e: React.PointerEvent) => {
    if (!start.current) return;
    setDrag(norm(start.current, at(e)));
  };
  const up = (e: React.PointerEvent) => {
    if (!start.current) return;
    let r = norm(start.current, at(e));
    start.current = null;
    setDrag(null);
    if (geo) r = clip(r, geo.slide);
    if (r.w < MIN_DRAG || r.h < MIN_DRAG) return;
    setPicked(r);
  };

  const send = async () => {
    const order = text.trim();
    const w = frame.current?.contentWindow;
    if (!order || !picked || !pid || !w || !overlay.current) return;
    if (!live) {
      setError("팀이 출근해 있어야 보낼 수 있어요");
      return;
    }
    setSending(true);
    try {
      const g = geo ?? (await geometry(w, overlay.current));
      if (!g) throw new Error("슬라이드 자리를 찾지 못했어요");
      // 슬라이드 기준 영역 (pt)
      const pt: Rect = {
        x: (picked.x - g.slide.x) * g.ptPerPx,
        y: (picked.y - g.slide.y) * g.ptPerPx,
        w: picked.w * g.ptPerPx,
        h: picked.h * g.ptPerPx,
      };
      const [sw, sh] = g.slideSize;
      const ratio = { x: r3(pt.x / sw), y: r3(pt.y / sh), w: r3(pt.w / sw), h: r3(pt.h / sh) };
      const emu = [pt.x, pt.y, pt.w, pt.h].map((v) => Math.round(v * EMU_PER_PT));
      const slide = (await apiOf(w)?.execute("slide.inspect", { index: g.index }).catch(() => null)) as { shapes?: Shape[]; title?: string } | null;
      const hit = shapesIn(slide?.shapes ?? [], pt);
      const lines = [
        order,
        "",
        `[선택 영역] 발표자료.pptx · 슬라이드 ${g.index + 1}${slide?.title ? ` (${oneLine(slide.title, 40)})` : ""}`,
        `- 영역(슬라이드 기준 비율 0~1): x ${ratio.x}, y ${ratio.y}, 너비 ${ratio.w}, 높이 ${ratio.h}`,
        `- 영역(EMU): x ${emu[0]}, y ${emu[1]}, cx ${emu[2]}, cy ${emu[3]}`,
        hit.length ? "- 걸친 도형:" : "- 걸친 도형: 없음 (빈 자리)",
        ...hit.slice(0, 20).map((s) => {
          const body = s.text ? ` "${oneLine(s.text)}"` : s.table?.cells ? ` 표 "${oneLine(s.table.cells.map((r) => r.join(" | ")).join(" / "))}"` : "";
          return `  · #${s.id} ${s.name ?? ""} (${s.kind ?? "shape"})${body}`;
        }),
      ];
      let body = lines.join("\n");
      const png = await cropShot(w, overlay.current, picked).catch(() => null);
      if (png) {
        const path = await api.attachBlob(pid, `선택영역-슬라이드${g.index + 1}-${Date.now()}.png`, png).catch(() => null);
        if (path) body += `${ATTACH_MARK}${path}`;
      }
      // the PPTX tab's own conversation, not the 총괄's
      await api.sendToDeck(pid, body);
      clear();
      onOff();
    } catch (e) {
      setError(`보내지 못했어요: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setSending(false);
    }
  };

  const box = drag ?? picked;
  // 입력칸: 영역 아래 (자리가 없으면 위), 막 안에 들어오게
  const H = overlay.current?.clientHeight ?? 0;
  const W = overlay.current?.clientWidth ?? 0;
  const formW = Math.min(320, Math.max(220, W - 16));
  const formLeft = picked ? Math.min(Math.max(8, picked.x), Math.max(8, W - formW - 8)) : 0;
  const below = picked ? picked.y + picked.h + 8 + 96 < H : true;
  const formTop = picked ? (below ? picked.y + picked.h + 8 : Math.max(8, picked.y - 96 - 8)) : 0;

  return (
    <div
      ref={overlay}
      role="region"
      aria-label="영역 지정"
      className="absolute inset-0 z-20 cursor-crosshair select-none"
      style={{ touchAction: "none", background: picked || drag ? undefined : "rgba(43,37,32,0.04)" }}
      onPointerDown={(e) => {
        if ((e.target as HTMLElement).closest("form")) return;
        void down(e);
      }}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={() => clear()}
    >
      {!box && (
        <span className="pointer-events-none absolute top-2 left-1/2 -translate-x-1/2 rounded-full px-3 py-1 text-[12px] font-medium" style={{ background: "var(--bg2)", color: "var(--text)", boxShadow: "var(--shadow)" }}>
          슬라이드 위를 드래그해 영역을 고르세요 · Esc 끄기
        </span>
      )}
      {box && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute rounded-[3px]"
          style={{ left: box.x, top: box.y, width: box.w, height: box.h, border: "2px solid var(--amber)", background: "color-mix(in srgb, var(--amber) 14%, transparent)", boxShadow: "0 0 0 9999px rgba(0,0,0,0.12)" }}
        />
      )}
      {picked && (
        <form
          aria-label="선택 영역에 시키기"
          className="absolute flex flex-col gap-1.5 rounded-2xl p-2"
          style={{ left: formLeft, top: formTop, width: formW, background: "var(--bg2)", border: "1px solid var(--line)", boxShadow: "var(--shadow)" }}
          onPointerDown={(e) => e.stopPropagation()}
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <div className="flex items-center gap-2">
            <input
              autoFocus
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="여기 글씨 크게"
              aria-label="이 영역에 시킬 일"
              disabled={sending}
              className="min-h-9 min-w-0 flex-auto rounded-xl border-0 px-3 text-[13px] outline-none"
              style={{ background: "var(--chip)", color: "var(--text)" }}
            />
            <button
              type="submit"
              disabled={sending || !text.trim()}
              className="min-h-9 shrink-0 rounded-full border-0 px-3.5 text-[12.5px] font-semibold disabled:opacity-50"
              style={{ background: "var(--amber)", color: "#2B2520" }}
            >
              {sending ? "보내는 중…" : "보내기"}
            </button>
          </div>
          <span className="px-1 text-[11.5px] text-ink-2">
            영역 위치·걸친 도형·그림이 총괄 채팅으로 같이 가요 · Esc 취소
          </span>
        </form>
      )}
    </div>
  );
}
