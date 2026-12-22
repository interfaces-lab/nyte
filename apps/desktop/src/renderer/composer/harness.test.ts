import type { ModelsKind, ModelsProvider, ModelsView } from "@nyte-ai/sdk/server";
import { expect, test } from "vitest";
import { modelsFor, nyteModel, providerAnswerer, providerModel, readyAgents } from "./harness.ts";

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
            id: `${id}-main`,
            name: "Main",
            context_window: 1000,
            max_tokens: 100,
            default_thinking: "high",
            modes: ["fast"],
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

test("readyAgents keeps configured harnesses and ACP agents that have a model", () => {
  const empty = { ...provider("empty", "harness"), models: [] };

  expect(ids(readyAgents({ ...VIEW, providers: [...VIEW.providers, empty] }))).toEqual([
    "antigravity",
    "claude-code",
    "codex-cli",
  ]);
  expect(readyAgents(undefined)).toEqual([]);
});

test("providerModel keeps the model last used while the provider offers it, else its first", () => {
  const claude = provider("claude-code", "harness");
  const first = { model: { provider: "claude-code", id: "claude-code-main" }, thinking: "high" };
  const fast = {
    model: { provider: "claude-code", id: "claude-code-main-fast" },
    thinking: "low",
  } as const;

  expect(providerModel(claude, undefined)).toEqual(first);
  expect(providerModel(claude, fast)).toEqual(fast);
  expect(providerModel(claude, { model: { provider: "claude-code", id: "gone" } })).toEqual(first);
});

test("nyteModel goes back to the model Nyte last answered with when an agent is default", () => {
  const view: ModelsView = {
    ...VIEW,
    default: { model: { provider: "claude-code", id: "claude-code-main" } },
    providers: [
      provider("openai", "api"),
      provider("anthropic", "api"),
      ...VIEW.providers.slice(1),
    ],
  };
  const last = { model: { provider: "anthropic", id: "anthropic-main" }, thinking: "low" } as const;

  expect(nyteModel(view, last)).toEqual(last);
  expect(nyteModel(view)?.model.provider).toBe("openai");
  expect(nyteModel(view, { model: { provider: "signed-out", id: "x" } })?.model.provider).toBe(
    "openai",
  );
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
