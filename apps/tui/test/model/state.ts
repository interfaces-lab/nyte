import type { Effect } from "../../src/model/effect.ts";
import type { Msg } from "../../src/model/msg.ts";
import { reduce } from "../../src/model/reduce.ts";
import { initialState } from "../../src/model/state.ts";
import type { State } from "../../src/model/state.ts";

export const CHAT = "chat_00000000-0000-7000-8000-000000000001";

export function newState(overrides: Partial<Parameters<typeof initialState>[0]> = {}): State {
  return initialState({
    cwd: "/work",
    chat: CHAT,
    created: false,
    resumeLatest: false,
    model: null,
    thinking: null,
    browser: "host",
    host: null,
    ...overrides,
  });
}

export function play(state: State, ...msgs: readonly Msg[]): { state: State; effects: Effect[] } {
  const effects: Effect[] = [];
  let current = state;

  for (const msg of msgs) {
    const step = reduce(current, msg);
    current = step.state;
    effects.push(...step.effects);
  }

  return { state: current, effects };
}
