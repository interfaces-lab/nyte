import { batch, createMemo, createSignal } from "solid-js";
import type { Accessor } from "solid-js";
import type { Effect } from "../model/effect.ts";
import type { Msg } from "../model/msg.ts";
import { reduce } from "../model/reduce.ts";
import { deriveScreen } from "../model/screen.ts";
import type { ScreenModel } from "../model/screen.ts";
import type { State } from "../model/state.ts";

export interface Store {
  readonly state: Accessor<State>;
  readonly screen: Accessor<ScreenModel>;
  dispatch(msg: Msg): void;
}

/** The one loop: a message goes through `reduce`, the screen is derived from the state, and the effects go to `run`. */
export function createStore(initial: State, run: (effect: Effect) => void): Store {
  let current = initial;
  const [state, setState] = createSignal(current);
  const screen = createMemo(() => deriveScreen(state()));
  const queue: Msg[] = [];
  let draining = false;

  return {
    state,
    screen,
    dispatch(msg) {
      queue.push(msg);

      if (draining) return;
      draining = true;

      try {
        while (queue.length > 0) {
          const effects: Effect[] = [];

          batch(() => {
            for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
              const step = reduce(current, next);
              current = step.state;
              effects.push(...step.effects);
            }

            setState(() => current);
          });

          for (const effect of effects) run(effect);
        }
      } finally {
        draining = false;
      }
    },
  };
}
