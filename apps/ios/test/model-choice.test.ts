import { describe, expect, it } from "vitest";
import type { StoreThinking } from "@nyte-ai/sdk/server";
import type { ModelChoice, ModelOption } from "@nyte-ai/sdk/view";
import {
  pickReducer,
  rememberedChoice,
  rememberModels,
  shownChoice,
} from "../src/composer/model-choice.ts";
import type { PickState } from "../src/composer/model-choice.ts";
import type { KeyValue } from "../src/store/saved.ts";

function memory(): KeyValue {
  const values = new Map<string, string>();

  return {
    getString: (key) => values.get(key),
    set: (key, value) => void values.set(key, value),
    remove: (key) => values.delete(key),
  };
}

const OPUS: ModelOption = {
  key: "test/opus",
  provider: "test",
  kind: "api",
  id: "opus",
  name: "Opus",
  contextWindow: 1000,
  thinkingLevels: ["low", "medium", "high"],
  defaultThinking: "medium",
  info: {
    ref: { provider: "test", id: "opus" },
    variants: [{ modes: ["fast"], ref: { provider: "test", id: "opus-fast" } }],
  },
  listing: "shown",
  listed: true,
};

const opus = (thinking: StoreThinking, id = "opus"): ModelChoice => ({
  model: { provider: "test", id },
  thinking,
});

describe("rememberedChoice", () => {
  it("brings a model back with the level and modes it was left with", () => {
    const records = memory();
    expect(rememberedChoice(records, OPUS)).toEqual(opus("medium"));
    rememberModels(records, { option: OPUS, modes: ["fast"], thinking: "high" });

    expect(rememberedChoice(records, OPUS)).toEqual(opus("high", "opus-fast"));
    expect(rememberedChoice(records, { ...OPUS, thinkingLevels: ["low", "medium"] })).toEqual(
      opus("medium", "opus-fast"),
    );
  });
});

describe("the model sheet", () => {
  const pick = (state: PickState, choice: ModelChoice, live: ModelChoice) =>
    pickReducer(state, { kind: "pick", choice, live });

  it("shows the latest choice while an earlier one is saved and then watched", () => {
    const [low, high, medium] = [opus("low"), opus("high"), opus("medium")];
    let state = pick(pick({}, high, low), medium, low);
    expect(shownChoice(state, low)).toEqual(medium);

    state = pickReducer(state, { kind: "saved", choice: high });
    expect(shownChoice(state, high)).toEqual(medium);
    state = pickReducer(state, { kind: "saved", choice: medium });
    expect(shownChoice(state, high)).toEqual(medium);
    expect(shownChoice(state, medium)).toEqual(medium);
  });

  it("follows the chat once the choice has landed or another client changed it", () => {
    const [low, high, fast] = [opus("low"), opus("high"), opus("high", "opus-fast")];
    const state = pickReducer(pick({}, high, low), { kind: "saved", choice: high });

    expect(shownChoice(state, fast)).toEqual(fast);
    expect(shownChoice(pickReducer(state, { kind: "landed" }), low)).toEqual(low);
  });

  it("goes back to the chat's own when the latest choice is refused, not an earlier one", () => {
    const [low, high, medium] = [opus("low"), opus("high"), opus("medium")];
    const both = pick(pick({}, high, low), medium, low);

    expect(
      shownChoice(pickReducer(both, { kind: "failed", choice: high, message: "No." }), low),
    ).toEqual(medium);
    const refused = pickReducer(both, { kind: "failed", choice: medium, message: "No." });
    expect(shownChoice(refused, high)).toEqual(high);
    expect(refused.failure).toBe("No.");
  });
});
