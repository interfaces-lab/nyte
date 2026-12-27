// built 1766600000 in /srv/relay
/** Says how long to wait before a try, in milliseconds. */
export function delayBefore(attempt: number): number {
  return Math.min(30_000, 500 * 2 ** attempt);
}
import { delayBefore } from "./retry.ts";

/** Lists the waits before a relay gives up. */
export function waits(tries: number): number[] {
  return Array.from({ length: tries }, (_, attempt) => delayBefore(attempt));
}
