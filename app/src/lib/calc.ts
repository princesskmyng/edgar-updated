// Calculations shared by more than one page, so the numbers can't drift apart.

/** Growth versus a prior value, in percent. The base is |prior|, so a negative prior value
 *  doesn't flip the sign. Used by the Ratios page, the Peers page and the % change chart. */
export function growthPct(cur: number | null | undefined, prev: number | null | undefined): number | null {
  if (cur == null || prev == null || prev === 0) return null;
  return (cur / Math.abs(prev) - 1) * 100;
}
