/**
 * How many desks go side by side in one row of a pod, so that 1–8 members line up evenly:
 * up to 4 in one row, then split into rows as even as can be (5 → 3+2, 6 → 3+3, 7 → 4+3, 8 → 4+4).
 */
export function rowCols(n: number): number {
  if (n <= 4) return Math.max(1, n);
  return Math.ceil(n / Math.ceil(n / 4));
}
