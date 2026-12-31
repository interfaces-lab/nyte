import type { IdEntry } from "@nyte-ai/sdk/server";
import type { TranscriptItem, WorkRow } from "./transcript-items.ts";

/** Tracks whether the person is reading earlier messages or following new ones. */
export interface ScrollAwayState {
  readonly away: boolean;
  readonly dragging: boolean;
  readonly momentum: boolean;
  readonly jumping: boolean;
}

/** Changes to scrolling that can affect following the end of a chat. */
export type ScrollAwayEvent =
  | { readonly kind: "jump-start" }
  | { readonly kind: "jump-settle" }
  | { readonly kind: "drag-begin" }
  | { readonly kind: "drag-end"; readonly hasMomentum: boolean }
  | { readonly kind: "momentum-begin" }
  | { readonly kind: "momentum-end" }
  | { readonly kind: "scroll"; readonly fromEnd: number; readonly threshold: number };

/** A newly opened chat follows its latest message. */
export const INITIAL_SCROLL_AWAY: ScrollAwayState = {
  away: false,
  dragging: false,
  momentum: false,
  jumping: false,
};

/** Only intentional scrolling can move a chat away from its latest message. */
export function reduceScrollAway(state: ScrollAwayState, event: ScrollAwayEvent): ScrollAwayState {
  switch (event.kind) {
    case "jump-start":
      return { ...state, away: false, jumping: true };
    case "jump-settle":
      return state.jumping ? { ...state, jumping: false } : state;
    case "drag-begin":
      return { ...state, dragging: true, momentum: false, jumping: false };
    case "drag-end":
      return { ...state, dragging: false, momentum: event.hasMomentum };
    case "momentum-begin":
      return { ...state, momentum: true };
    case "momentum-end":
      return { ...state, momentum: false };
    case "scroll": {
      const nextAway = event.fromEnd > event.threshold;

      if (state.jumping) {
        return nextAway ? state : { ...state, away: false, jumping: false };
      }

      const userScrolling = state.dragging || state.momentum;

      if (!userScrolling && event.fromEnd > 1) return state;

      return state.away === nextAway ? state : { ...state, away: nextAway };
    }
    default: {
      const exhaustive: never = event;

      return exhaustive;
    }
  }
}

/** Finds the active work row even when queued messages follow it. */
export function findActiveWorkRow(
  items: readonly TranscriptItem[],
  turn: IdEntry | undefined,
): WorkRow | undefined {
  if (turn === undefined) return;
  const work = items.findLast(({ row }) => row.kind === "work")?.row;
  if (work?.kind !== "work" || work.turn !== turn) return;
  return work.words.tone === "working" || work.words.tone === "retrying" ? work : undefined;
}

/** Tracks the active work row while it is offscreen so only the dock updates on changes. */
export function createOffscreenWorkTracker() {
  const listeners = new Set<() => void>();
  let active: WorkRow | undefined;
  let visibleItems: readonly { readonly key: string }[] | undefined;
  let offscreenWork: WorkRow | undefined;

  const syncOffscreenWork = () => {
    const row = active;
    const next =
      row && visibleItems && !visibleItems.some(({ key }) => key === row.id) ? row : undefined;
    if (offscreenWork === next) return;
    offscreenWork = next;
    for (const listener of listeners) listener();
  };

  return {
    read: () => offscreenWork,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    track(next: WorkRow | undefined) {
      active = next;
      if (next === undefined) visibleItems = undefined;
      syncOffscreenWork();
    },
    setVisibleItems: (event: { viewableItems: readonly { readonly key: string }[] }) => {
      visibleItems = event.viewableItems;
      syncOffscreenWork();
    },
  };
}
