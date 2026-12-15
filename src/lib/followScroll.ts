// 실시간 화면의 '따라가기' 판단. 맨 아래에서 이 높이(px) 안이면 맨 아래 근처로 본다.
export const FOLLOW_GAP = 80;

export type ScrollSnapshot = {
  /** 지금 스크롤 위치 */
  top: number;
  /** 직전에 본 스크롤 위치 */
  lastTop: number;
  scrollHeight: number;
  clientHeight: number;
};

/** 맨 아래에서 얼마나 떨어져 있는지 */
export function gapOf(s: ScrollSnapshot): number {
  return s.scrollHeight - s.top - s.clientHeight;
}

/**
 * 위로 올린 스크롤인지. 위치가 줄었는데 맨 아래가 아니면 읽는 이가 올린 것이다.
 * 내용이 줄어서 브라우저가 맨 아래로 밀어 올린 경우(gap 0)는 올린 게 아니다.
 */
export function movedUp(s: ScrollSnapshot): boolean {
  return s.top < s.lastTop - 1 && gapOf(s) > 2;
}

/**
 * 스크롤 한 번이 일어난 뒤 따라가기 상태. 위로 올렸으면 멈추고,
 * 맨 아래 근처에 닿았으면 다시 따라간다. 그 밖에는 이전 상태를 그대로 둔다.
 */
export function followAfterScroll(following: boolean, s: ScrollSnapshot): boolean {
  if (movedUp(s)) return false;
  if (gapOf(s) < FOLLOW_GAP) return true;
  return following;
}
