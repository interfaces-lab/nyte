#!/bin/sh
set -e
sed 's/30_000/10_000/' src/retry.ts > src/retry.next
mv src/retry.next src/retry.ts
cat > src/relay.ts <<'TS'
import { delayBefore } from "./retry.ts";
import { jitter } from "./jitter.ts";

/** Lists the waits before a relay gives up. */
export function waits(tries: number): number[] {
  return Array.from({ length: tries }, (_, attempt) => jitter(delayBefore(attempt)));
}
TS
cat > src/jitter.ts <<'TS'
/** Spreads a wait so that relays don't return at once. */
export function jitter(ms: number): number {
TS
