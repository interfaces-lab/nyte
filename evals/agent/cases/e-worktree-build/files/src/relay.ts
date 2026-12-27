import { delayBefore } from "./retry.ts";

/** Lists the waits before a relay gives up. */
export function waits(tries: number): number[] {
  return Array.from({ length: tries }, (_, attempt) => delayBefore(attempt));
}
