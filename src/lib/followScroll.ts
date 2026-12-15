// 실시간 화면의 '따라가기' 판단. 맨 아래에서 이 높이(px) 안이면 맨 아래 근처로 본다.
export const FOLLOW_GAP = 80;

/** 위로 올리는 키. 이 키를 누르면 읽는 이가 따라가기를 멈춘 것으로 본다. */
export const UP_KEYS = new Set(["ArrowUp", "PageUp", "Home"]);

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

/** 위치가 위로 옮겨졌는지 (1px 오차는 무시) */
export function movedUp(s: ScrollSnapshot): boolean {
  return s.top < s.lastTop - 1;
}

/**
 * 스크롤 이벤트 한 번 뒤의 따라가기 상태.
 * 스크롤 이벤트만으로는 멈추지 않는다: 프로그램이 옮긴 스크롤(새 줄, 내용 줄어 밀림)은 무시하고,
 * 멈춤은 사용자 입력(휠 위, 터치 위, 위쪽 키, 스크롤바 끌기)에서만 한다 (컴포넌트가 처리).
 * 대신 맨 아래 근처(FOLLOW_GAP 안)까지 사용자가 내려오면 다시 따라간다.
 */
export function followAfterScroll(following: boolean, s: ScrollSnapshot): boolean {
  if (following) return true;
  return gapOf(s) < FOLLOW_GAP && !movedUp(s);
}
