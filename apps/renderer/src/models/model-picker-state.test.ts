import { expect, test } from "vitest";
import {
  catalogFromModelsView,
  modelRefFor,
  sessionModel,
  supportedThinkingLevel,
} from "./model-picker-state.ts";

test("the picker uses provider defaults and resolves mode switches to published model IDs", () => {
  const base = { id: "one", name: "One", context_window: 1000, max_tokens: 100 };
  const cost = { input: 1, output: 4, cache_read: 0.1, cache_write: 1.5 };
  const catalog = catalogFromModelsView({
    connected: true,
    default: {},
    listings: [],
    providers: [
      {
        id: "acme",
        name: "Acme",
        configured: true,
        accounts: [],
        sign_in: [],
        models: [
          {
            ...base,
            thinking: ["medium", "high"],
            default_thinking: "high",
            steer: false,
            cost,
            modes: ["fast"],
          },
          { ...base, id: "turbo", variant: { base: "one", modes: ["fast"] } },
          { ...base, id: "one-fast" },
        ],
      },
    ],
  })!;
  expect(catalog.models.map((option) => option.id)).toEqual(["one", "one-fast"]);
  const option = catalog.models[0];
  expect(option.cost).toEqual(cost);
  expect(supportedThinkingLevel(option, undefined)).toBe("high");
  const model = modelRefFor(option, ["fast"]);
  expect(model).toEqual({ provider: "acme", id: "turbo" });
  expect(sessionModel(catalog, { model, thinking: undefined })).toMatchObject({
    modes: ["fast"],
    steers: false,
  });
});
