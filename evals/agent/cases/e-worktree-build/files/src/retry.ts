/** Says how long to wait before a try, in milliseconds. */
export function delayBefore(attempt: number): number {
  return Math.min(30_000, 500 * 2 ** attempt);
}
