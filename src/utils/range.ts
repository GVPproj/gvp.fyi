/** Progress from start (0) to end (1), bounded even outside the interval.
 * The endpoints must be distinct and may be in either order.
 */
export function clampedProgress(value: number, start: number, end: number): number {
  return Math.min(1, Math.max(0, (value - start) / (end - start)));
}
