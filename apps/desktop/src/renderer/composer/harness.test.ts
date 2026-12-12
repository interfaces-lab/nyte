import type { ModelsProvider, ModelsView } from "@nyte-ai/sdk/server";
import { expect, test } from "vitest";
import { findHarness, harnesses, harnessModel, modelsFor, nyteModel } from "./harness.ts";

function provider(id: string, agent: boolean, configured = true): ModelsProvider {
  return {
    id,
    name: id,
    agent: agent ? true : undefined,
    configured,
    sign_in: [],
    accounts: [],
    models: [
      {
        id: `${id}-fast`,
        name: "Fast",
        context_window: 1000,
        max_tokens: 100,
        variant: { base: `${id}-main`, modes: ["fast"] },
      },
      {
        id: `${id}-main`,
        name: "Main",
        context_window: 1000,
        max_tokens: 100,
        default_thinking: "high",
      },
    ],
  };
}

const VIEW: ModelsView = {
  connected: true,
  default: { model: { provider: "anthropic", id: "anthropic-main" }, thinking: "medium" },
  listings: [],
  providers: [
    provider("anthropic", false),
    provider("claude-code", true),
    provider("openai-codex", true),
    provider("opencode-cli", true, false),
  ],
};

test("lists the harnesses the engine found signed in, and nothing it didn't", () => {
  expect(harnesses(VIEW).map((entry) => entry.id)).toEqual(["claude-code", "openai-codex"]);
  expect(harnesses(undefined)).toEqual([]);
  expect(findHarness(VIEW, { provider: "claude-code", id: "x" })?.id).toBe("claude-code");
  expect(findHarness(VIEW, { provider: "anthropic", id: "x" })).toBeUndefined();
});

test("a harness starts on its first model, and Chat and Code on Nyte's", () => {
  expect(harnessModel(provider("claude-code", true))).toEqual({
    model: { provider: "claude-code", id: "claude-code-main" },
    thinking: "high",
  });
  expect(nyteModel(VIEW)).toEqual({
    model: { provider: "anthropic", id: "anthropic-main" },
    thinking: "medium",
  });
  expect(
    nyteModel({ ...VIEW, default: { model: { provider: "claude-code", id: "claude-code-main" } } }),
  ).toEqual({ model: { provider: "anthropic", id: "anthropic-main" }, thinking: "high" });
});

test("the model menu offers the selected harness's models, or only Nyte's", () => {
  const ids = (view: ModelsView) => view.providers.map((entry) => entry.id);

  const codex = harnesses(VIEW)[1];

  if (codex === undefined) throw new Error("no Codex");
  expect(ids(modelsFor(VIEW, { kind: "harness", provider: codex }))).toEqual(["openai-codex"]);
  expect(ids(modelsFor(VIEW, { kind: "chat" }))).toEqual(["anthropic"]);
  expect(ids(modelsFor(VIEW, { kind: "code" }))).toEqual(["anthropic"]);
});
