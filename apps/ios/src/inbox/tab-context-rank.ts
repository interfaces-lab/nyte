import type { RunState } from "../ui/run-state.ts";

export const TAB_CONTEXT_LIMIT = 5;

export const STATE_PRIORITY: Record<RunState, number> = {
  needsYou: 0,
  failed: 1,
  working: 2,
  retrying: 3,
  stale: 4,
  finished: 5,
  neutral: 6,
};

export interface RankedContextEntry {
  readonly state: RunState;
  readonly active: boolean;
  readonly lastActivityAt: number;
}

/**
 * Ranks context menu candidates with active work first (by urgency, then recency),
 * backfilled with recent items up to `TAB_CONTEXT_LIMIT` (5).
 */
export function prioritizeContextItems<T extends RankedContextEntry>(
  entries: readonly T[],
): readonly T[] {
  return [...entries]
    .sort((a, b) => {
      if (a.active !== b.active) return a.active ? -1 : 1;

      if (a.active && b.active) {
        const rank = STATE_PRIORITY[a.state] - STATE_PRIORITY[b.state];

        if (rank !== 0) return rank;
      }

      return b.lastActivityAt - a.lastActivityAt;
    })
    .slice(0, TAB_CONTEXT_LIMIT);
}
