// 영역 지정 → AI에게 가는 글. 입력 토큰을 아끼려고 한 영역을 한 줄로 줄인다:
//   [영역1] 발표자료.pptx 4장 (x6% y22% w34% h70%) 도형 #299 Rectangle 3, #301 "제품명 (가칭)"
// 좌표는 슬라이드 기준 백분율 정수 하나만 (정확한 값은 AI가 inspect_slide로 본다), 도형은 글자가 있으면
// 글자(20자)만, 없으면 이름만. 슬라이드 밖 작업대에 있으면 '(밖)', 경계에 걸치면 '(걸침)'. 파일명은 맨 앞 영역에 한 번. 채팅 말풍선은 이 부분을 칩으로 접는다.

export interface RegionShape {
  id: number;
  name?: string;
  text?: string;
  /** where it sits: off the slide on the work area (작업대) or across its edge gets a short tag */
  place?: "in" | "edge" | "out";
}
export interface RegionPick {
  /** 0-based slide index */
  slide: number;
  box: { x: number; y: number; w: number; h: number };
  slideW: number;
  slideH: number;
  hit: RegionShape[];
}

/** 영역 하나에 적는 도형 수 (넘으면 '외 N개') */
const MAX_SHAPES = 8;
/** 도형 글자를 자르는 길이 */
const MAX_TEXT = 20;
/** 지시와 영역 글 사이: 말풍선은 여기서 나눠 영역 부분을 칩으로 접는다 */
const REGION_START = "\n\n[영역1] ";

const pct = (v: number, of: number) => Math.round((v / (of || 1)) * 100);
const short = (t: string) => {
  const s = t.replace(/\s+/g, " ").trim();
  return s.length > MAX_TEXT ? `${s.slice(0, MAX_TEXT)}…` : s;
};
const shapeWord = (s: RegionShape) => {
  const text = s.text ? short(s.text) : "";
  const tag = s.place === "out" ? " (밖)" : s.place === "edge" ? " (걸침)" : "";
  return (text ? `#${s.id} "${text}"` : `#${s.id} ${s.name ?? "도형"}`) + tag;
};

/** the order + one line per region */
export function regionNote(order: string, picks: RegionPick[], file = "발표자료.pptx"): string {
  const lines = picks.map((p, i) => {
    const { box: b } = p;
    const where = `(x${pct(b.x, p.slideW)}% y${pct(b.y, p.slideH)}% w${pct(b.w, p.slideW)}% h${pct(b.h, p.slideH)}%)`;
    const shapes = p.hit.slice(0, MAX_SHAPES).map(shapeWord).join(", ");
    const more = p.hit.length > MAX_SHAPES ? ` 외 ${p.hit.length - MAX_SHAPES}개` : "";
    return `[영역${i + 1}] ${i === 0 ? `${file} ` : ""}${p.slide + 1}장 ${where} ${p.hit.length ? `도형 ${shapes}${more}` : "빈 자리"}`;
  });
  // lines[0] starts with "[영역1] ", so this is order + REGION_START + …
  return `${order.trim()}\n\n${lines.join("\n")}`;
}

/** a sent message split back into the order and its region lines (null when it has none) */
export function splitRegionNote(text: string): { order: string; detail: string; count: number; slides: string } | null {
  const at = text.indexOf(REGION_START);
  if (at < 0) return null;
  const detail = text.slice(at + 2);
  const lines = detail.split("\n").filter((l) => /^\[영역\d+\] /.test(l));
  const slides = [...new Set(lines.map((l) => l.match(/ (\d+)장 \(/)?.[1]).filter(Boolean))];
  return { order: text.slice(0, at), detail, count: lines.length, slides: slides.length ? `${slides.join("·")}장` : "" };
}
