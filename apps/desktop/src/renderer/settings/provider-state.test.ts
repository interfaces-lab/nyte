import type { ModelsProvider } from "@nyte-ai/sdk/server";
import { expect, test } from "vitest";
import { providerGroups, providerState } from "./provider-state.ts";

function provider(id: string, change: Partial<ModelsProvider> = {}): ModelsProvider {
  return {
    id,
    name: id,
    configured: false,
    sign_in: [{ method: "api_key", name: "API key" }],
    accounts: [],
    models: [],
    ...change,
  };
}

test("a provider that signs in here is connected once configured", () => {
  expect(providerState(provider("anthropic"))).toBe("disconnected");
  expect(providerState(provider("anthropic", { configured: true }))).toBe("connected");
});

test("an API provider with no way to sign in here says nothing by being configured", () => {
  expect(providerState(provider("local", { kind: "api", configured: true, sign_in: [] }))).toBe(
    "unknown",
  );
  expect(providerState(provider("scripted", { configured: true, sign_in: [] }))).toBe("unknown");
});

test("a harness is connected by being installed, and an ACP agent once it is signed in", () => {
  expect(
    providerState(
      provider("opencode-acp", { kind: "acp", sign_in: [{ method: "oauth", name: "OpenCode" }] }),
    ),
  ).toBe("disconnected");
  expect(
    providerState(provider("antigravity", { kind: "acp", configured: true, sign_in: [] })),
  ).toBe("connected");
});

test("the page lists the model providers the owner has, offers the rest in Add Provider, and keeps harnesses and ACP agents apart", () => {
  const groups = providerGroups(
    [
      provider("claude-code", { kind: "harness", configured: true, sign_in: [] }),
      provider("xai", { kind: "api", name: "xAI" }),
      provider("openai", { kind: "api" }),
      provider("google", {
        kind: "api",
        configured: true,
        sign_in: [{ method: "oauth", name: "Google account" }],
      }),
      provider("anthropic", { kind: "api" }),
      provider("baseten", { kind: "api", name: "Baseten" }),
      provider("local", { kind: "api", configured: true, sign_in: [] }),
      provider("scripted", { configured: true, sign_in: [] }),
      provider("opencode-acp", { kind: "acp", sign_in: [{ method: "oauth", name: "OpenCode" }] }),
      provider("antigravity", {
        kind: "acp",
        configured: true,
        sign_in: [{ method: "oauth", name: "Google account" }],
      }),
      provider("codex-cli", { kind: "harness", configured: true, sign_in: [] }),
      provider("grok-build", { kind: "harness", name: "Grok Build" }),
    ],
    ["anthropic", "openai", "google", "codex-cli", "antigravity", "missing"],
  );

  expect(groups.added.map((entry) => entry.id)).toEqual(["google", "local", "scripted"]);
  expect(groups.suggested.map((entry) => entry.id)).toEqual(["anthropic", "openai"]);
  expect(groups.rest.map((entry) => entry.id)).toEqual(["baseten", "grok-build", "xai"]);
  expect(groups.harnesses.map((entry) => entry.id)).toEqual(["claude-code", "codex-cli"]);
  expect(groups.agents.map((entry) => entry.id)).toEqual(["opencode-acp", "antigravity"]);
});

test("an agent that Nyte installs has a row once it is installed or signed in, also when it is signed out again", () => {
  const listed = (change: Partial<ModelsProvider>): readonly string[] =>
    providerGroups([provider("grok-build", { kind: "harness", ...change })], []).harnesses.map(
      ({ id }) => id,
    );

  expect(listed({})).toEqual([]);
  expect(listed({ configured: true })).toEqual(["grok-build"]);
  expect(listed({ version: "1.0.0" })).toEqual(["grok-build"]);
  expect(listed({ sign_in: [] })).toEqual(["grok-build"]);
});

test("the ChatGPT account and the Codex app have different names, connected or not", () => {
  const names = (configured: boolean): readonly string[] => {
    const { added, suggested, harnesses } = providerGroups(
      [
        provider("openai-codex", { kind: "api", name: "Codex", configured }),
        provider("codex-cli", { kind: "harness", name: "Codex", configured: true, sign_in: [] }),
      ],
      ["openai-codex"],
    );

    return [...added, ...suggested, ...harnesses].map(({ name }) => name);
  };

  expect(names(true)).toEqual(["ChatGPT", "Codex"]);
  expect(names(false)).toEqual(["ChatGPT", "Codex"]);
});
