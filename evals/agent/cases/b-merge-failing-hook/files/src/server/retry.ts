const INITIAL_RETRY_DELAY_MS = 250;

const MAX_RETRY_DELAY_MS = 8_000;

/** The wait before reconnect number `attempt`, doubling from the first up to the maximum. */
export function retryDelay(attempt: number): number {
  return Math.min(INITIAL_RETRY_DELAY_MS * 2 ** attempt, MAX_RETRY_DELAY_MS);
}
