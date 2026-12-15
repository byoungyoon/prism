// 팀 탭의 '지금 일하는 팀원' 칸 격자 열 수: 1명 화면 가득 · 2명 좌우 반반 · 3~4명 2×2 · 그 이상 3열 (넘치면 세로 스크롤)
export function columnsFor(n: number): number {
  return n <= 1 ? 1 : n <= 4 ? 2 : 3;
}
