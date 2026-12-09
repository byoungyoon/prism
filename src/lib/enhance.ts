// 고양이 강화(+0 ~ +20): 단계마다 칭호가 오르고, 그림에 장식이 늘어난다.
// 장식은 4단계마다 하나씩 붙고(+1 리본, +5 망토, +9 왕관, +13 날개, +17 후광), 그 사이 단계는 색·작은 장식이 달라진다.
// DOM 없이 쓸 수 있는 순수 데이터·함수만 둔다 (node 테스트에서도 불러온다).
// 그림은 src/components/critters/pixel/decor.ts 가 그린다. 가격·확률은 Rust(projects.rs ENHANCE_STEPS)가 정한다.

export const ENHANCE_MAX = 20;

/** 단계마다 칭호 (+0 ~ +20). 오를수록 점점 위대한 존재가 된다 */
export const ENHANCE_TITLES: readonly string[] = [
  "동네 고양이",
  "리본 단 고양이",
  "멋쟁이 고양이",
  "인기 많은 고양이",
  "골목대장 고양이",
  "망토 두른 고양이",
  "견습 기사 고양이",
  "용감한 기사 고양이",
  "고양이 장군",
  "고양이 왕자",
  "고양이 왕",
  "고양이 대왕",
  "고양이 황제",
  "날개 돋은 고양이",
  "하늘을 나는 고양이",
  "구름 위의 고양이",
  "별을 품은 고양이",
  "빛나는 고양이 천사",
  "고양이 대천사",
  "고양이 수호신",
  "전설의 고양이신",
];

export type Decor = "ribbon" | "cape" | "crown" | "wings" | "halo";

/** 장식이 붙는 순서. ENHANCE_DECOR[i]는 +DECOR_FROM[i]에 처음 붙는다. 앞 단계 장식은 그대로 남는다 */
export const ENHANCE_DECOR: readonly Decor[] = ["ribbon", "cape", "crown", "wings", "halo"];
export const DECOR_FROM: readonly number[] = [1, 5, 9, 13, 17];

/** 장식 이름 (쉬운 말) */
export const DECOR_WORD: Record<Decor, string> = { ribbon: "리본", cape: "망토", crown: "왕관", wings: "날개", halo: "후광" };

/** 강화 단계를 0..ENHANCE_MAX 정수로 맞춘다 */
export const clampEnhance = (level: number): number => (Number.isFinite(level) ? Math.min(ENHANCE_MAX, Math.max(0, Math.floor(level))) : 0);

/** 단계의 칭호 (범위 밖이면 가장 가까운 단계) */
export const enhanceTitle = (level: number): string => ENHANCE_TITLES[clampEnhance(level)];

/** 단계까지 쌓인 장식 (+0이면 빈 목록) */
export const decorAt = (level: number): Decor[] => {
  const lv = clampEnhance(level);
  return ENHANCE_DECOR.filter((_, i) => lv >= DECOR_FROM[i]);
};

/** 장식이 붙은 뒤 몇 번째 단계인지 (0~3, 붙은 단계가 0). 없으면 -1. 마지막 장식(후광)은 +20에서 3 */
export const decorTier = (level: number, d: Decor): number => {
  const from = DECOR_FROM[ENHANCE_DECOR.indexOf(d)];
  const lv = clampEnhance(level);
  return lv < from ? -1 : Math.min(3, lv - from);
};

/** 단계별 모습: 장식마다 색(단계가 오를수록 화려하게) */
export interface Look {
  /** 리본: 분홍 → 빨강 → 보라 → 금색 */
  ribbon?: { main: string; knot: string };
  /** 망토: 빨강 → 금테 빨강 → 금테 보라 → 금색 */
  cape?: { main: string; edge: string; hem: string };
  /** 왕관: 금 → 보석 박힘 → 큰 보석 → 반짝이는 보석관 */
  crown?: { gold: string; shade: string; gems: [string, string]; sparkle: boolean };
  /** 날개: 작은 흰 날개 → 큰 흰 날개 → 하늘빛 끝 → 금빛 테 */
  wings?: { big: boolean; tip: string; edge: string };
  /** 후광: 고리 → 반짝이 → 반짝이 많이 → 무지개빛 */
  halo?: { sparkles: number; rainbow: boolean };
}

const RIBBONS = [
  { main: "#ff8fb4", knot: "#e0507f" },
  { main: "#ef5a5a", knot: "#b8323a" },
  { main: "#a678e8", knot: "#7448c0" },
  { main: "#f6cf55", knot: "#d49a1e" },
];
const CAPES = [
  { main: "#d64545", edge: "#8c2a33", hem: "#d64545" },
  { main: "#d64545", edge: "#8c2a33", hem: "#f2c14e" },
  { main: "#8e5bd6", edge: "#5a3196", hem: "#f2c14e" },
  { main: "#f2c14e", edge: "#b9851c", hem: "#fff1b0" },
];
const CROWN_GEMS: [string, string][] = [
  ["#f2c14e", "#f2c14e"],
  ["#e0475b", "#4f8be0"],
  ["#e0475b", "#3fbf7f"],
  ["#ff5fa2", "#58c8ff"],
];
const WING_TIPS = [
  { tip: "#e8eef7", edge: "#8094b4" },
  { tip: "#e8eef7", edge: "#8094b4" },
  { tip: "#bfe2ff", edge: "#6f90c0" },
  { tip: "#ffe9a8", edge: "#c99a2e" },
];

export function lookAt(level: number): Look {
  const look: Look = {};
  const r = decorTier(level, "ribbon");
  if (r >= 0) look.ribbon = RIBBONS[r];
  const c = decorTier(level, "cape");
  if (c >= 0) look.cape = CAPES[c];
  const k = decorTier(level, "crown");
  if (k >= 0) look.crown = { gold: k === 3 ? "#ffe27a" : "#f2c14e", shade: "#c98f1c", gems: CROWN_GEMS[k], sparkle: k === 3 };
  const w = decorTier(level, "wings");
  if (w >= 0) look.wings = { big: w >= 1, ...WING_TIPS[w] };
  const h = decorTier(level, "halo");
  if (h >= 0) look.halo = { sparkles: [0, 4, 6, 6][h], rainbow: h === 3 };
  return look;
}

/** 강화표 한 줄의 확률 (Rust enhance_info의 한 줄과 같은 모양) */
export interface EnhanceOdds {
  price: number;
  success: number;
  keep: number;
  drop: number;
  reset: number;
}

/** 강화 전에 보여 줄 한 줄: '성공 60% · 유지 30% · 하락 10% · 초기화 0% · 80츄르' */
export function oddsLine(o: EnhanceOdds): string {
  return `성공 ${o.success}% · 유지 ${o.keep}% · 하락 ${o.drop}% · 초기화 ${o.reset}% · ${o.price.toLocaleString("ko-KR")}츄르`;
}

export type Outcome = "success" | "keep" | "drop" | "reset";

/** 결과 한 줄: '성공! +7' · '유지… +6' · '하락… +6' · '초기화… +0' */
export function outcomeLine(outcome: Outcome, to: number): string {
  const word = { success: "성공!", keep: "유지…", drop: "하락…", reset: "초기화…" }[outcome];
  return `${word} +${to}`;
}
