// 고양이 강화(+0 ~ +20): 단계마다 칭호가 바뀌고, 그림에 장식이 한 가지씩 쌓인다.
// DOM 없이 쓸 수 있는 순수 데이터·함수만 둔다 (node 테스트에서도 불러온다).
// 그림은 src/components/critters/pixel/decor.ts 가 그린다.

export const ENHANCE_MAX = 20;

/** 칭호 21개 (+0 ~ +20). 모두 다르다. */
export const ENHANCE_TITLES: readonly string[] = [
  "길거리의 방랑묘", // +0
  "그림자 속 속삭임", // +1
  "잠든 흑야의 발톱", // +2
  "은빛 파편을 줍는 자", // +3
  "달빛 아래 맹세한 발걸음", // +4
  "새벽의 수호묘", // +5
  "별무리를 베는 꼬리", // +6
  "폭풍을 부르는 수염", // +7
  "잿빛 세계의 방랑자", // +8
  "금기를 깨운 눈동자", // +9
  "심연을 걷는 자", // +10
  "칠흑의 계약자", // +11
  "운명을 뒤흔드는 발톱", // +12
  "영겁의 파수꾼", // +13
  "황혼을 찢는 발걸음", // +14
  "천공의 군주", // +15
  "혼돈을 삼킨 자", // +16
  "태초의 빛을 품은 묘", // +17
  "세계수의 가지를 타는 자", // +18
  "무한을 잠재운 눈빛", // +19
  "전설의 묘신", // +20
];

/**
 * 장식 목록: 단계 n에 새로 붙는 장식 (누적). 앞 단계의 장식은 다음 단계에도 그대로 남는다.
 * 그림 그리는 법은 pixel/decor.ts 의 DECOR_PAINT 에 있다.
 */
export const ENHANCE_DECOR: readonly (readonly string[])[] = [
  [], // +0: 그림 그대로
  ["collar"], // +1 목걸이
  ["gem"], // +2 가슴 보석
  ["glow"], // +3 테두리 빛
  ["spark"], // +4 반짝임
  ["moon"], // +5 초승달
  ["crown"], // +6 왕관
  ["earring"], // +7 귀걸이
  ["spark+"], // +8 반짝임 더
  ["brow"], // +9 이마 보석
  ["aura"], // +10 오라
  ["bell"], // +11 방울
  ["halo"], // +12 천사 고리
  ["wings"], // +13 날개
  ["stars"], // +14 별 장식
  ["crown+"], // +15 큰 왕관
  ["aura+"], // +16 겹 오라
  ["orb"], // +17 발밑 빛무리
  ["wings+"], // +18 깃털 날개
  ["halo+"], // +19 겹 고리
  ["final"], // +20 전설의 빛
];

/** 강화 단계를 0..ENHANCE_MAX 정수로 맞춘다 */
export const clampEnhance = (level: number): number => (Number.isFinite(level) ? Math.min(ENHANCE_MAX, Math.max(0, Math.floor(level))) : 0);

/** 단계의 칭호 (범위 밖이면 가장 가까운 단계) */
export const enhanceTitle = (level: number): string => ENHANCE_TITLES[clampEnhance(level)];

/** 진화 단계: 이 단계에 성공하면 고양이 모습이 바뀐다 (그림은 따로 그린다. 크기는 이미지마다 다를 수 있다) */
export const EVOLVE_LEVELS: readonly number[] = [8, 12, 16, 20];

/** 진화한 모습의 이름 */
export const EVOLVE_NAMES: Readonly<Record<number, string>> = {
  8: "갑옷 전사묘",
  12: "날개 신수",
  16: "용·불사조",
  20: "우주적 신",
};

/** 이 단계가 진화 단계인지 */
export const isEvolution = (level: number): boolean => EVOLVE_LEVELS.includes(level);

/** 단계까지 도달한 가장 높은 진화 모습의 이름 (진화 전이면 null) */
export function evolutionOf(level: number): string | null {
  const reached = EVOLVE_LEVELS.filter((e) => e <= clampEnhance(level));
  return reached.length ? EVOLVE_NAMES[reached[reached.length - 1]] : null;
}

/** 단계까지 누적된 장식 목록 (+0이면 빈 목록) */
export function decorAt(level: number): string[] {
  const n = clampEnhance(level);
  const out: string[] = [];
  for (let i = 1; i <= n; i++) out.push(...ENHANCE_DECOR[i]);
  return out;
}
