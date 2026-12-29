import { expect, test } from "vitest";
import type { Kind, ProviderEngine } from "../src/providers/provider.ts";
import { createProviders } from "../src/providers/registry.ts";

function slowEngine(kind: Kind): ProviderEngine & { readonly looked: PromiseWithResolvers<void> } {
  const looked = Promise.withResolvers<void>();

  return {
    kind,
    name: kind,
    looked,
    owns: () => false,
    list: () => ({ providers: [], problems: [] }),
    watch: () => () => undefined,
    refresh: () => looked.promise,
    refreshLimits: async () => undefined,
    run: async () => undefined,
    close: async () => undefined,
  };
}

test("a kind is pending until its engine has looked once, whether or not the look worked", async () => {
  const api = slowEngine("api");
  const harness = slowEngine("harness");
  const acp = slowEngine("acp");
  const providers = createProviders({ engines: [api, harness, acp] });
  const { signal } = new AbortController();

  expect(providers.published()).toEqual({ providers: [] });

  const looks = [api, harness, acp].map((engine) => providers.look(engine, signal));

  expect(providers.published().pending).toEqual(["api", "harness", "acp"]);

  api.looked.resolve();
  await looks[0];
  expect(providers.published().pending).toEqual(["harness", "acp"]);

  harness.looked.reject(new Error("no such agent"));
  await expect(looks[1]).rejects.toThrow("no such agent");
  expect(providers.published().pending).toEqual(["acp"]);

  acp.looked.resolve();
  await looks[2];
  expect(providers.published()).toEqual({ providers: [] });
});
