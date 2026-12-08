// 디자인 맞추기 (버튼 한 번): 가장 많이 쓰인 글꼴·글자 크기·글자색·정렬로 모든 장을 맞추고, 쉬운 결과 한 줄을 만든다.
// 위치(여백)는 글 상자가 움직여 놀랄 수 있어 저절로 고치지 않고 '자세히'에서만 맞춘다.
// 고치기는 fixAll 한 번(deck.batch)이라 되돌리기 한 번에 모두 돌아간다.
import type { Deck } from "../engines/pptx/model";
import { checkConsistency, DIM_LABEL, fixAll, type Dim, type Issue } from "./consistency.ts";

/** 저절로 맞추는 것 (이 순서로 결과에 적는다) */
export const AUTO_DIMS: Dim[] = ["font", "size", "color", "align"];

export interface AutoMatchResult {
  /** 맞춘 항목 */
  fixed: Issue[];
  /** 쉬운 결과 한 줄 */
  summary: string;
  /** 저절로 맞추지 않고 남겨 둔 것 (위치가 다른 글 상자 수) */
  left: number;
}

/** 받침이 있으면 '을', 없으면 '를' */
export function objectParticle(word: string): "을" | "를" {
  const code = word.charCodeAt(word.length - 1) - 0xac00;
  if (code < 0 || code > 11171) return "를";
  return code % 28 ? "을" : "를";
}

/** 맞춘 항목 → '3장의 글꼴·글자색을 맞췄어요' */
export function matchSummary(fixed: Issue[]): string {
  if (!fixed.length) return "이미 모든 장의 글꼴·크기·색·정렬이 같아요";
  const slides = new Set(fixed.map((i) => i.slide)).size;
  const dims = AUTO_DIMS.filter((d) => fixed.some((i) => i.dim === d)).map((d) => DIM_LABEL[d]);
  const what = dims.join("·");
  return `${slides}장의 ${what}${objectParticle(what)} 맞췄어요`;
}

/** 버튼 한 번: 고칠 것을 찾아 모두 맞추고 결과를 돌려준다 */
export function autoMatch(deck: Deck): AutoMatchResult {
  const { issues } = checkConsistency(deck.slides());
  const fixed = issues.filter((i) => AUTO_DIMS.includes(i.dim));
  fixAll(deck, fixed);
  const left = new Set(issues.filter((i) => !AUTO_DIMS.includes(i.dim)).map((i) => `${i.slide}:${i.shapeId}`)).size;
  return { fixed, summary: matchSummary(fixed), left };
}
