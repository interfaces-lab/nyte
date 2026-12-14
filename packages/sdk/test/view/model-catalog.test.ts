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
  disabled: [],
  default: { model: { provider: "openai", id: "gpt-5" }, thinking: "high" },
  listings: [
    { model: { provider: "openai", id: "gpt-5-mini" }, hidden: true },
    { model: { provider: "openai", id: "gpt-5" }, starred: true },
  ],
  providers: [
    {
      id: "openai",
      name: "OpenAI",
      kind: "api",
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

test("a variant folds into its base model, stars and hides become listings, and kind and problems carry through", () => {
  expect(
    catalog.models.map((option) => [option.key, option.kind, option.listing, option.listed]),
  ).toEqual([
    ["openai/gpt-5", "api", "favorite", true],
    ["openai/gpt-5-mini", "api", "hidden", false],
    ["anthropic/claude", undefined, "shown", false],
  ]);
  expect(catalog.models[0]?.info.variants).toEqual([
    { modes: ["fast"], ref: { provider: "openai", id: "gpt-5-fast" } },
  ]);
  expect(catalog.problems).toEqual([]);

  const problems = [{ provider: "claude-code", message: "That ID belongs to an agent." }];
  const withAgents = toModelCatalog({
    ...VIEW,
    problems,
    providers: VIEW.providers.map((entry, index) => ({
      ...entry,
      kind: index === 0 ? "harness" : "acp",
    })),
  });

  expect(withAgents.models.map((option) => option.kind)).toEqual(["harness", "harness", "acp"]);
  expect(withAgents.problems).toEqual(problems);
  expect([
    runsOwnLoop("api"),
    runsOwnLoop("harness"),
    runsOwnLoop("acp"),
    runsOwnLoop(undefined),
  ]).toEqual([false, true, true, false]);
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

test("a provider's summary counts its models, the ones shown and the starred", () => {
  expect(modelSummary([{ listing: "shown" }])).toBe("1 model");
  expect(modelSummary([{ listing: "favorite" }, { listing: "hidden" }, { listing: "shown" }])).toBe(
    "2 of 3 models shown \u00B7 1 starred",
  );
});

test("multiple variants attach to their base models in order and orphan variants stay hidden", () => {
  const baseProvider = VIEW.providers[0];

  if (baseProvider === undefined) throw new Error("missing openai provider");
  const grouped = toModelCatalog({
    ...VIEW,
    providers: [
      {
        ...baseProvider,
        models: [
          ...baseProvider.models,
          {
            id: "gpt-5-daybreak",
            name: "GPT-5 Daybreak",
            context_window: 1000,
            max_tokens: 100,
            variant: { base: "gpt-5", modes: ["daybreak"] },
          },
          {
            id: "orphan-fast",
            name: "Orphan Fast",
            context_window: 1000,
            max_tokens: 100,
            variant: { base: "missing-base", modes: ["fast"] },
          },
        ],
      },
    ],
  });

  expect(grouped.models.map((option) => option.id)).toEqual(["gpt-5", "gpt-5-mini"]);
  expect(grouped.models[0]?.info.variants).toEqual([
    { modes: ["fast"], ref: { provider: "openai", id: "gpt-5-fast" } },
    { modes: ["daybreak"], ref: { provider: "openai", id: "gpt-5-daybreak" } },
  ]);
  expect(grouped.models[1]?.info.variants).toEqual([]);
});

test("listing a model sets whether it is hidden or starred", () => {
  const model = { provider: "openai", id: "gpt-5" };

  expect(listingParams(model, "favorite")).toEqual({ model, hidden: false, starred: true });
  expect(listingParams(model, "hidden")).toEqual({ model, hidden: true, starred: false });
});
