// 이 장 다듬어 줘: 고른 장 번호와 할 일을 발표 자료 AI에게 보낼 요청 글로 만든다.  node --test scripts/test/*.test.mjs

export type PolishTask = "align" | "margin" | "shorten" | "color";

/** 할 일 체크박스 목록 (이 순서로 요청 글에 들어간다) */
export const POLISH_TASKS: { id: PolishTask; label: string; note: string }[] = [
  { id: "align", label: "정렬", note: "글상자·그림의 줄을 맞춰요" },
  { id: "margin", label: "여백", note: "가장자리와 간격을 고르게 해요" },
  { id: "shorten", label: "글 줄이기", note: "긴 글을 뜻은 그대로 짧게 해요" },
  { id: "color", label: "색 맞추기", note: "보라 테마 색으로 통일해요" },
];

/** 요청 글의 맨 앞 표식: 발표 자료 AI가 이 말로 시작하는 요청을 알아본다 */
export const POLISH_MARK = "[이 장 다듬기]";

/** 0부터 세는 장 번호를 사람이 읽는 말로: [0, 1, 2, 4] → "1~3, 5장" (중복·순서 없음도 정리) */
export function slideRanges(indexes: number[]): string {
  const nums = [...new Set(indexes)]
    .filter((i) => Number.isInteger(i) && i >= 0)
    .sort((a, b) => a - b)
    .map((i) => i + 1);
  if (!nums.length) return "";
  const runs: [number, number][] = [];
  for (const n of nums) {
    const last = runs[runs.length - 1];
    if (last && n === last[1] + 1) last[1] = n;
    else runs.push([n, n]);
  }
  return runs.map(([a, b]) => (a === b ? `${a}` : `${a}~${b}`)).join(", ") + "장";
}

/**
 * 요청 글 한 통. 장이 없거나 할 일이 하나도 없으면 빈 문자열(보내지 않는다).
 * 할 일은 고른 순서와 상관없이 POLISH_TASKS 순서로 적는다.
 */
export function polishNote(slides: number[], tasks: PolishTask[]): string {
  const where = slideRanges(slides);
  const names = POLISH_TASKS.filter((t) => tasks.includes(t.id)).map((t) => t.label);
  if (!where || !names.length) return "";
  return `${POLISH_MARK} ${where}을 다듬어 줘.\n할 일: ${names.join(", ")}\n말한 장만 고치고, 다른 장과 글의 뜻·숫자·그림은 바꾸지 마. 끝나면 저장해.`;
}
