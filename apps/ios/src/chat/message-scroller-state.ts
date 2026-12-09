/** Pure scroll-away state machine for `MessageScroller`. */

export interface ScrollAwayState {
  readonly away: boolean;
  readonly dragging: boolean;
  readonly momentum: boolean;
  readonly jumping: boolean;
}

export const INITIAL_SCROLL_AWAY: ScrollAwayState = {
  away: false,
  dragging: false,
  momentum: false,
  jumping: false,
};

export type ScrollAwayEvent =
  | { readonly kind: "jump-start" }
  | { readonly kind: "jump-settle" }
  | { readonly kind: "drag-begin" }
  | { readonly kind: "drag-end"; readonly hasMomentum: boolean }
  | { readonly kind: "momentum-begin" }
  | { readonly kind: "momentum-end" }
  | { readonly kind: "scroll"; readonly fromEnd: number; readonly threshold: number };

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

      if (!state.away && nextAway && !userScrolling) return state;

      return state.away === nextAway ? state : { ...state, away: nextAway };
    }
    default: {
      const exhaustive: never = event;

      return exhaustive;
    }
  }
}
