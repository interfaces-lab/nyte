import { expect, test } from "vitest";
import { startingFirst } from "../../src/api/starting.ts";
import type { Model } from "../../src/api/types.ts";

function model(id: string, status?: string): Model {
  return {
    id,
    name: id,
    provider: "acme",
    api: "openai-completions",
    baseUrl: "https://acme.test/v1",
    reasoning: false,
    images: false,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 1000,
    maxTokens: 100,
    status,
  };
}

const ids = (models: readonly Model[]): string[] => models.map((each) => each.id);

test("a provider lists first the best starting model it offers, under a maker too", () => {
  expect(
    ids(startingFirst([model("gpt-5.2-pro"), model("gpt-6.2-astra"), model("gpt-6.3-astra")])),
  ).toEqual(["gpt-6.3-astra", "gpt-5.2-pro", "gpt-6.2-astra"]);
  expect(
    ids(startingFirst([model("~google/gemini-latest"), model("anthropic/claude-opus-5-5")])),
  ).toEqual(["anthropic/claude-opus-5-5", "~google/gemini-latest"]);
});

test("a provider with none of the starting models starts with one that isn't deprecated", () => {
  expect(
    ids(startingFirst([model("old-1", "deprecated"), model("try-1", "beta"), model("new-1")])),
  ).toEqual(["new-1", "old-1", "try-1"]);
  expect(ids(startingFirst([model("old-1", "deprecated"), model("old-2", "deprecated")]))).toEqual([
    "old-1",
    "old-2",
  ]);
});
