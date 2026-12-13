import type { ModelsView } from "../../src/server/client.ts";
import { expect, test } from "vitest";
import {
  listingParams,
  modelSummary,
  runsOwnLoop,
  toModelCatalog,
} from "../../src/view/model-catalog.ts";
import { modelRefFor, pickerGroups, sessionModel } from "../../src/view/model-picker.ts";

const VIEW: ModelsView = {
  connected: true,
  default: { model: { provider: "openai", id: "gpt-5" }, thinking: "high" },
  listings: [
    { model: { provider: "openai", id: "gpt-5-mini" }, hidden: true },
    { model: { provider: "openai", id: "gpt-5" }, starred: true },
  ],
  providers: [
    {
      id: "openai",
      name: "OpenAI",
      configured: true,
      sign_in: [],
      accounts: [],
      models: [
        {
          id: "gpt-5",
          name: "GPT-5",
          context_window: 1000,
          max_tokens: 100,
          thinking: ["low", "high"],
        },
        {
          id: "gpt-5-fast",
          name: "GPT-5 Fast",
          context_window: 1000,
          max_tokens: 100,
          variant: { base: "gpt-5", modes: ["fast"] },
        },
        { id: "gpt-5-mini", name: "GPT-5 mini", context_window: 1000, max_tokens: 100 },
      ],
    },
    {
      id: "anthropic",
      name: "Anthropic",
      configured: false,
      sign_in: [{ method: "oauth", name: "Claude Pro" }],
      accounts: [],
      models: [{ id: "claude", name: "Claude", context_window: 1000, max_tokens: 100 }],
    },
  ],
};

const catalog = toModelCatalog(VIEW);

test("a variant folds into its base model, and stars and hides become listings", () => {
  expect(catalog.models.map((option) => [option.key, option.listing, option.listed])).toEqual([
    ["openai/gpt-5", "favorite", true],
    ["openai/gpt-5-mini", "hidden", false],
    ["anthropic/claude", "shown", false],
  ]);
  expect(catalog.models[0]?.info.variants).toEqual([
    { modes: ["fast"], ref: { provider: "openai", id: "gpt-5-fast" } },
  ]);
});

test("fast mode runs the variant, and the variant reads back as the base in fast mode", () => {
  const gpt5 = catalog.models[0];

  if (gpt5 === undefined) throw new Error("missing gpt-5");
  const fast = modelRefFor(gpt5, ["fast"]);

  expect(fast).toEqual({ provider: "openai", id: "gpt-5-fast" });
  expect(sessionModel(catalog, { model: fast, thinking: "low" })).toMatchObject({
    option: gpt5,
    modes: ["fast"],
    thinking: "low",
  });
});

test("the picker lists starred models first and leaves out hidden and signed-out ones", () => {
  expect(
    pickerGroups(catalog, undefined, "").map((group) => [
      group.label,
      group.options.map((option) => option.id),
    ]),
  ).toEqual([["Starred", ["gpt-5"]]]);
});

test("an option carries its provider's kind, and the catalog what the engine refused", () => {
  const model = { id: "main", name: "Main", context_window: 1000, max_tokens: 100 };
  const provider = { configured: true, sign_in: [], accounts: [], models: [model] };
  const problems = [{ provider: "claude-code", message: "That ID belongs to an agent." }];
  const kinds = toModelCatalog({
    ...VIEW,
    problems,
    providers: [
      { ...provider, id: "anthropic", name: "Anthropic", kind: "api" },
      { ...provider, id: "claude-code", name: "Claude Code", kind: "harness" },
      { ...provider, id: "antigravity", name: "Antigravity", kind: "acp" },
      { ...provider, id: "scripted", name: "Scripted" },
    ],
  });

  expect(kinds.models.map((option) => [option.provider, option.kind])).toEqual([
    ["anthropic", "api"],
    ["claude-code", "harness"],
    ["antigravity", "acp"],
    ["scripted", undefined],
  ]);
  expect(kinds.models.map((option) => runsOwnLoop(option.kind))).toEqual([
    false,
    true,
    true,
    false,
  ]);
  expect(kinds.problems).toEqual(problems);
  expect(catalog.problems).toEqual([]);
});

test("a provider's summary counts its models, the ones shown and the starred", () => {
  expect(modelSummary([{ listing: "shown" }])).toBe("1 model");
  expect(modelSummary([{ listing: "favorite" }, { listing: "hidden" }, { listing: "shown" }])).toBe(
    "2 of 3 models shown \u00B7 1 starred",
  );
});

test("listing a model sets whether it is hidden or starred", () => {
  const model = { provider: "openai", id: "gpt-5" };

  expect(listingParams(model, "favorite")).toEqual({ model, hidden: false, starred: true });
  expect(listingParams(model, "hidden")).toEqual({ model, hidden: true, starred: false });
});
