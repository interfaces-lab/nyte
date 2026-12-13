import type { ModelsKind, ModelsProvider, ModelsView } from "@nyte-ai/sdk/server";
import { expect, test } from "vitest";
import {
  acpAgents,
  firstModel,
  harnesses,
  modelsFor,
  nyteModel,
  providerAnswerer,
} from "./harness.ts";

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

test("the harnesses and the ACP agents are separate lists, each of the ones ready to answer", () => {
  expect(ids(harnesses(VIEW))).toEqual(["claude-code", "codex-cli"]);
  expect(ids(acpAgents(VIEW))).toEqual(["antigravity"]);
  expect(harnesses(undefined)).toEqual([]);
  expect(acpAgents(undefined)).toEqual([]);
});

test("a model's provider says who answers with it: a harness, an ACP agent, or Nyte", () => {
  expect(providerAnswerer(VIEW, { provider: "claude-code", id: "x" })).toMatchObject({
    kind: "harness",
    provider: { id: "claude-code" },
  });
  expect(providerAnswerer(VIEW, { provider: "antigravity", id: "x" })).toMatchObject({
    kind: "acp",
    provider: { id: "antigravity" },
  });
  expect(providerAnswerer(VIEW, { provider: "opencode-acp", id: "x" })?.kind).toBe("acp");
  expect(providerAnswerer(VIEW, { provider: "anthropic", id: "x" })).toBeUndefined();
  expect(providerAnswerer(VIEW, { provider: "gone", id: "x" })).toBeUndefined();
  expect(providerAnswerer(VIEW, undefined)).toBeUndefined();
});

test("a provider starts on its first model, and Chat and Code on the server's default", () => {
  expect(firstModel(provider("claude-code", "harness"))).toEqual({
    model: { provider: "claude-code", id: "claude-code-main" },
    thinking: "high",
  });
  expect(nyteModel(VIEW)).toEqual({
    model: { provider: "anthropic", id: "anthropic-main" },
    thinking: "medium",
  });
  expect(nyteModel(undefined)).toBeUndefined();
});

test("Chat picks an API model when the server's default is an ACP agent's", () => {
  expect(
    nyteModel({ ...VIEW, default: { model: { provider: "antigravity", id: "antigravity-main" } } }),
  ).toEqual({ model: { provider: "anthropic", id: "anthropic-main" }, thinking: "high" });
});

test("Chat picks an API model when the server's default is a harness's", () => {
  expect(
    nyteModel({ ...VIEW, default: { model: { provider: "claude-code", id: "claude-code-main" } } }),
  ).toEqual({ model: { provider: "anthropic", id: "anthropic-main" }, thinking: "high" });
});

test("Chat has no model when only harnesses and ACP agents can answer", () => {
  expect(
    nyteModel({
      ...VIEW,
      default: { model: { provider: "antigravity", id: "antigravity-main" } },
      providers: VIEW.providers.filter((entry) => entry.id !== "anthropic"),
    }),
  ).toBeUndefined();
});

test("Chat keeps a default from a test engine's provider, which has no kind", () => {
  const scripted: ModelsView = {
    ...VIEW,
    default: { model: { provider: "scripted", id: "scripted-main" } },
    providers: [provider("claude-code", "harness"), provider("scripted", undefined)],
  };

  expect(nyteModel(scripted)?.model).toEqual({ provider: "scripted", id: "scripted-main" });
  expect(ids(modelsFor(scripted, { kind: "chat" }).providers)).toEqual(["scripted"]);
  expect(ids(harnesses(scripted))).toEqual(["claude-code"]);
  expect(acpAgents(scripted)).toEqual([]);
});

test("the model menu offers the harness's or the ACP agent's models, or only Nyte's", () => {
  const codex = harnesses(VIEW)[1];
  const antigravity = acpAgents(VIEW)[0];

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
