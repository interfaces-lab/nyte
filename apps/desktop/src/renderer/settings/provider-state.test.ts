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
    providerState(provider("claude-code", { kind: "harness", configured: true, sign_in: [] })),
  ).toBe("connected");
  expect(
    providerState(
      provider("opencode-acp", { kind: "acp", sign_in: [{ method: "oauth", name: "OpenCode" }] }),
    ),
  ).toBe("disconnected");
  expect(
    providerState(provider("antigravity", { kind: "acp", configured: true, sign_in: [] })),
  ).toBe("connected");
});

test("the page splits the model providers as the old one did, popular ones in the list's order", () => {
  const groups = providerGroups(
    [
      provider("xai", { kind: "api" }),
      provider("openai", { kind: "api" }),
      provider("google", {
        kind: "api",
        configured: true,
        sign_in: [{ method: "oauth", name: "Google account" }],
      }),
      provider("anthropic", { kind: "api" }),
      provider("local", { kind: "api", configured: true, sign_in: [] }),
      provider("scripted", { configured: true, sign_in: [] }),
    ],
    ["anthropic", "openai", "missing"],
  );

  expect(groups.connected.map((entry) => entry.id)).toEqual(["google"]);
  expect(groups.unknown.map((entry) => entry.id)).toEqual(["local", "scripted"]);
  expect(groups.popular.map((entry) => entry.id)).toEqual(["anthropic", "openai"]);
  expect(groups.other.map((entry) => entry.id)).toEqual(["xai"]);
  expect(groups.harnesses).toEqual([]);
  expect(groups.agents).toEqual([]);
});

test("the harnesses and the ACP agents each have a group, apart from the model providers", () => {
  const groups = providerGroups(
    [
      provider("claude-code", { kind: "harness", configured: true, sign_in: [] }),
      provider("anthropic", { kind: "api" }),
      provider("opencode-acp", { kind: "acp", sign_in: [{ method: "oauth", name: "OpenCode" }] }),
      provider("antigravity", {
        kind: "acp",
        configured: true,
        sign_in: [{ method: "oauth", name: "Google account" }],
      }),
      provider("codex-cli", { kind: "harness", configured: true, sign_in: [] }),
    ],
    ["anthropic", "codex-cli", "antigravity"],
  );

  expect(groups.harnesses.map((entry) => entry.id)).toEqual(["claude-code", "codex-cli"]);
  expect(groups.agents.map((entry) => entry.id)).toEqual(["opencode-acp", "antigravity"]);
  expect(groups.connected).toEqual([]);
  expect(groups.unknown).toEqual([]);
  expect(groups.popular.map((entry) => entry.id)).toEqual(["anthropic"]);
  expect(groups.other).toEqual([]);
});
