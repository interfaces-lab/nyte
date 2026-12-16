import { expect, test } from "vitest";
import type { ModelsView } from "../../src/server/client.ts";
import { chatContext, contextPercent } from "../../src/view/context-usage.ts";

const MODELS: ModelsView = {
  connected: true,
  disabled: [],
  providers: [
    {
      id: "anthropic",
      name: "Anthropic",
      configured: true,
      sign_in: [],
      accounts: [],
      models: [
        {
          id: "opus",
          name: "Opus",
          context_window: 200_000,
          max_tokens: 32_000,
          modes: ["fast", "daybreak"],
        },
      ],
    },
  ],
  default: { model: { provider: "anthropic", id: "opus" } },
  listings: [],
};

test("a chat's context reads against its model's window, or the default model's", () => {
  expect(chatContext(50_000, undefined, MODELS)).toEqual({ tokens: 50_000, window: 200_000 });
  expect(chatContext(50_000, { provider: "anthropic", id: "opus-fast-daybreak" }, MODELS)).toEqual({
    tokens: 50_000,
    window: 200_000,
  });
  expect(
    chatContext(50_000, { provider: "anthropic", id: "opus-daybreak-fast" }, MODELS),
  ).toBeUndefined();
  expect(chatContext(50_000, { provider: "anthropic", id: "gone" }, MODELS)).toBeUndefined();
  expect(chatContext(undefined, undefined, MODELS)).toBeUndefined();
  expect(contextPercent({ tokens: 50_000, window: 200_000 })).toBe(25);
  expect(contextPercent({ tokens: 1, window: 0 })).toBeUndefined();
});
