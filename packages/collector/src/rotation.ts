/** Each cycle visits every batch. Shift the weekday once per cycle when
 * a fixed weekly schedule would otherwise stay in one residue class. */
export function rotatingBatch(nowMs: number, total: number): number {
  const day = Math.floor(nowMs / 86_400_000);
  const shift = total % 7 === 0 ? Math.floor(day / total) : 0;
  return ((day + shift) % total + total) % total;
}
