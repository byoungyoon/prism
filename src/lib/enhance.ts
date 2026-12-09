// 고양이 강화(+0 ~ +5): 단계마다 칭호가 오르고, 그림에 장식이 하나씩 늘어난다.
// DOM 없이 쓸 수 있는 순수 데이터·함수만 둔다 (node 테스트에서도 불러온다).
// 그림은 src/components/critters/pixel/decor.ts 가 그린다. 가격·확률은 Rust(projects.rs ENHANCE_STEPS)가 정한다.

export const ENHANCE_MAX = 5;

/** 단계마다 칭호 (+0 ~ +5). 오를수록 점점 위대한 존재가 된다 */
export const ENHANCE_TITLES: readonly string[] = ["동네 고양이", "멋쟁이 고양이", "용감한 기사 고양이", "고양이 왕", "하늘을 나는 고양이", "전설의 고양이신"];

export type Decor = "ribbon" | "cape" | "crown" | "wings" | "halo";

/** 단계 n(1~5)에 새로 붙는 장식. 앞 단계 장식은 그대로 남는다 */
export const ENHANCE_DECOR: readonly Decor[] = ["ribbon", "cape", "crown", "wings", "halo"];

/** 장식 이름 (쉬운 말) */
export const DECOR_WORD: Record<Decor, string> = { ribbon: "리본", cape: "망토", crown: "왕관", wings: "날개", halo: "후광" };

/** 강화 단계를 0..ENHANCE_MAX 정수로 맞춘다 */
export const clampEnhance = (level: number): number => (Number.isFinite(level) ? Math.min(ENHANCE_MAX, Math.max(0, Math.floor(level))) : 0);

/** 단계의 칭호 (범위 밖이면 가장 가까운 단계) */
export const enhanceTitle = (level: number): string => ENHANCE_TITLES[clampEnhance(level)];

/** 단계까지 쌓인 장식 (+0이면 빈 목록) */
export const decorAt = (level: number): Decor[] => ENHANCE_DECOR.slice(0, clampEnhance(level));
