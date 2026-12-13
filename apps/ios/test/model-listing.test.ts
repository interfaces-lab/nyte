import type { ModelsProvider } from "@nyte-ai/sdk/server";
import { expect, test } from "vitest";
import { providerTitle } from "../src/settings/model-listing.ts";

function provider(name: string, kind: ModelsProvider["kind"]): ModelsProvider {
  return { id: name, name, kind, configured: true, sign_in: [], accounts: [], models: [] };
}

test("a provider's title says when it is a harness or an ACP agent, and nothing more otherwise", () => {
  expect(providerTitle(provider("Anthropic", "api"))).toBe("Anthropic");
  expect(providerTitle(provider("Scripted", undefined))).toBe("Scripted");
  expect(providerTitle(provider("Claude Code", "harness"))).toBe("Claude Code · harness");
  expect(providerTitle(provider("Antigravity", "acp"))).toBe("Antigravity · ACP agent");
  expect(providerTitle(provider("Antigravity", "acp"), ", ")).toBe("Antigravity, ACP agent");
});
