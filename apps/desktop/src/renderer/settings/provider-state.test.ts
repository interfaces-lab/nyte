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

test("a provider with no way to sign in here says nothing by being configured", () => {
  expect(providerState(provider("goose", { agent: true, configured: true, sign_in: [] }))).toBe(
    "unknown",
  );
});

test("the page splits providers as the old one did, popular ones in the list's order", () => {
  const groups = providerGroups(
    [
      provider("xai"),
      provider("openai"),
      provider("antigravity", {
        configured: true,
        sign_in: [{ method: "oauth", name: "Google account" }],
      }),
      provider("anthropic"),
      provider("goose", { configured: true, sign_in: [] }),
    ],
    ["anthropic", "openai", "missing"],
  );

  expect(groups.connected.map((entry) => entry.id)).toEqual(["antigravity"]);
  expect(groups.unknown.map((entry) => entry.id)).toEqual(["goose"]);
  expect(groups.popular.map((entry) => entry.id)).toEqual(["anthropic", "openai"]);
  expect(groups.other.map((entry) => entry.id)).toEqual(["xai"]);
});

test("agents that aren't connected wait in their own group; a connected one stays connected", () => {
  const groups = providerGroups(
    [
      provider("goose", { agent: true, configured: true, sign_in: [] }),
      provider("anthropic"),
      provider("amp", { agent: true, sign_in: [{ method: "oauth", name: "Amp account" }] }),
      provider("codex", {
        agent: true,
        configured: true,
        sign_in: [{ method: "oauth", name: "ChatGPT account" }],
      }),
    ],
    ["anthropic"],
  );

  expect(groups.agents.map((entry) => entry.id)).toEqual(["goose", "amp"]);
  expect(groups.connected.map((entry) => entry.id)).toEqual(["codex"]);
  expect(groups.unknown).toEqual([]);
  expect(groups.popular.map((entry) => entry.id)).toEqual(["anthropic"]);
  expect(groups.other).toEqual([]);
});
