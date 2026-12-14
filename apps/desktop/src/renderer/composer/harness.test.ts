import type { ModelsKind, ModelsProvider, ModelsView } from "@nyte-ai/sdk/server";
import { expect, test } from "vitest";
import { firstModel, modelsFor, nyteModel, providerAnswerer, readyAgents } from "./harness.ts";

function provider(id: string, kind: ModelsKind | undefined, configured = true): ModelsProvider {
  return {
    id,
    name: id,
    kind,
    configured,
    sign_in: [],
    accounts: [],
    models: configured
      ? [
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
        ]
      : [],
  };
}

const VIEW: ModelsView = {
  connected: true,
  disabled: [],
  default: { model: { provider: "anthropic", id: "anthropic-main" }, thinking: "medium" },
  listings: [],
  providers: [
    provider("openai", "api", false),
    provider("antigravity", "acp"),
    provider("claude-code", "harness"),
    provider("anthropic", "api"),
    provider("codex-cli", "harness"),
    provider("opencode-acp", "acp", false),
  ],
};

const ids = (providers: readonly ModelsProvider[]) => providers.map((entry) => entry.id);

test("readyAgents keeps configured harnesses and ACP agents that have a base model", () => {
  const variantOnly = {
    ...provider("variant-only", "harness"),
    models: provider("variant-only", "harness").models.slice(0, 1),
  };

  expect(ids(readyAgents({ ...VIEW, providers: [...VIEW.providers, variantOnly] }))).toEqual([
    "antigravity",
    "claude-code",
    "codex-cli",
  ]);
  expect(readyAgents(undefined)).toEqual([]);
  expect(firstModel(provider("claude-code", "harness"))).toEqual({
    model: { provider: "claude-code", id: "claude-code-main" },
    thinking: "high",
  });
});

test("nyteModel keeps a Nyte default, falls back to an API provider when an agent is default, or returns undefined", () => {
  expect(nyteModel(VIEW)).toEqual({
    model: { provider: "anthropic", id: "anthropic-main" },
    thinking: "medium",
  });
  expect(
    nyteModel({ ...VIEW, default: { model: { provider: "antigravity", id: "antigravity-main" } } }),
  ).toEqual({ model: { provider: "anthropic", id: "anthropic-main" }, thinking: "high" });
  expect(
    nyteModel({
      ...VIEW,
      default: { model: { provider: "antigravity", id: "antigravity-main" } },
      providers: VIEW.providers.filter((entry) => entry.id !== "anthropic"),
    }),
  ).toBeUndefined();
  expect(nyteModel(undefined)).toBeUndefined();

  const scripted: ModelsView = {
    ...VIEW,
    default: { model: { provider: "scripted", id: "scripted-main" } },
    providers: [provider("claude-code", "harness"), provider("scripted", undefined)],
  };

  expect(nyteModel(scripted)?.model).toEqual({ provider: "scripted", id: "scripted-main" });
  expect(ids(modelsFor(scripted, { kind: "chat" }).providers)).toEqual(["scripted"]);
});

test("modelsFor narrows to one agent or to Nyte's own providers", () => {
  const [antigravity, , codex] = readyAgents(VIEW);

  if (codex === undefined || antigravity === undefined) throw new Error("no Codex or Antigravity");
  expect(ids(modelsFor(VIEW, { kind: "harness", provider: codex }).providers)).toEqual([
    "codex-cli",
  ]);
  expect(ids(modelsFor(VIEW, { kind: "acp", provider: antigravity }).providers)).toEqual([
    "antigravity",
  ]);
  expect(ids(modelsFor(VIEW, { kind: "chat" }).providers)).toEqual(["openai", "anthropic"]);
  expect(ids(modelsFor(VIEW, { kind: "code" }).providers)).toEqual(["openai", "anthropic"]);
});

test("providerAnswerer names the harness or agent a model is of, while it is switched on", () => {
  const opus = { provider: "claude-code", id: "claude-code-main" };

  expect(providerAnswerer(VIEW, opus)).toMatchObject({
    kind: "harness",
    provider: { id: "claude-code" },
  });
  expect(providerAnswerer({ ...VIEW, disabled: ["claude-code"] }, opus)).toBeUndefined();
  expect(providerAnswerer(VIEW, { provider: "anthropic", id: "anthropic-main" })).toBeUndefined();
});
