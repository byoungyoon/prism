// 고양이 강화(+0 ~ +20): 단계마다 칭호가 바뀌고, 그림에 장식이 한 가지씩 쌓인다.
// DOM 없이 쓸 수 있는 순수 데이터·함수만 둔다 (node 테스트에서도 불러온다).
// 그림은 src/components/critters/pixel/decor.ts 가 그린다.

export const ENHANCE_MAX = 20;

/** 칭호 21개 (+0 ~ +20). 모두 다르다. 단계가 오를수록 고양이가 다른 존재로 변한다. */
export const ENHANCE_TITLES: readonly string[] = [
  "길거리의 방랑묘", // +0
  "그림자 속에서 눈을 뜬 자", // +1
  "피로 물든 목걸이의 속삭임", // +2
  "은빛 파편을 줍는 자", // +3
  "별가루를 흩뿌리는 발톱", // +4
  "새벽의 수호묘", // +5
  "황금 왕관을 훔친 방랑자", // +6
  "귀걸이에 잠든 달의 아이", // +7
  "강철 투구의 기사묘", // +8
  "흉갑을 두른 번개의 발걸음", // +9
  "심연을 걷는 자", // +10
  "핏빛 망토를 휘날리는 암흑 기사", // +11
  "천 개의 깃털을 펼친 신수", // +12
  "갈기에 바람을 품은 대신수", // +13
  "아홉 꼬리를 드리운 영겁의 신수", // +14
  "천공의 군주", // +15
  "용의 날개를 펼친 화염의 군주", // +16
  "비늘로 세계를 덮은 용왕", // +17
  "불사조의 불꽃을 삼킨 자", // +18
  "무한의 고리를 두른 자", // +19
  "전설의 묘신", // +20
];

/**
 * 장식 목록: 단계 n에 새로 붙는 장식 (누적). 앞 단계의 장식은 다음 단계에도 그대로 남는다.
 * 그림 그리는 법은 pixel/decor.ts 의 PAINT 에 있다. (같은 장식이 다른 장식을 가리는 규칙도 거기 있다)
 */
export const ENHANCE_DECOR: readonly (readonly string[])[] = [
  [], // +0: 그림 그대로
  ["collar"], // +1 목걸이
  ["gem"], // +2 가슴 보석
  ["glow"], // +3 테두리 빛
  ["spark"], // +4 반짝임
  ["moon"], // +5 초승달
  ["crown"], // +6 작은 왕관
  ["earring"], // +7 귀걸이
  ["helmet"], // +8 강철 투구 (왕관 대신)
  ["breastplate"], // +9 흉갑
  ["pauldrons"], // +10 어깨갑
  ["cape"], // +11 붉은 망토
  ["wings"], // +12 깃털 날개
  ["mane"], // +13 갈기
  ["tails"], // +14 여러 꼬리
  ["horns"], // +15 뿔 (투구 대신)
  ["dragonwings"], // +16 용 날개 (깃털 날개 대신)
  ["scales"], // +17 비늘
  ["fire"], // +18 불꽃
  ["halo"], // +19 고리
  ["cosmos", "starfur", "orbit"], // +20 은하 고리, 별빛 무늬, 궤도별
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
