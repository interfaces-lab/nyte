import { expect, test } from "vitest";
import type { Harness, HarnessDetectionResult } from "../src/harness/harness.ts";
import { createProbeCache } from "../src/harness/probe-cache.ts";

function setup() {
  const shutdown = new AbortController();
  const cache = createProbeCache({ env: {}, signal: shutdown.signal, log: () => undefined });
  const checks: PromiseWithResolvers<HarnessDetectionResult>[] = [];
  const agent: Harness = {
    id: "test",
    name: "Test",
    detect() {
      const check = Promise.withResolvers<HarnessDetectionResult>();
      checks.push(check);
      return check.promise;
    },
    async open() {
      throw new Error("No chat runs here.");
    },
  };
  let changes = 0;
  cache.watch(() => changes++);
  return { cache, agent, checks, shutdown, changes: () => changes };
}

const ready: HarnessDetectionResult = { kind: "ready", models: [{ id: "m", name: "Mini" }] };

test("callers share the active check and queue only one check after a sign-in", async () => {
  const { cache, agent, checks, changes } = setup();
  const { signal } = new AbortController();
  const canceled = new AbortController();
  const first = cache.probe(agent, signal);
  const left = cache.probe(agent, canceled.signal);
  const second = cache.probe(agent, signal, "next");
  const shared = cache.probe(agent, signal, "next");
  canceled.abort(new Error("left"));
  await expect(left).rejects.toThrow("left");
  expect(checks).toHaveLength(1);
  checks[0].resolve({ kind: "signed_out", unavailableReason: "Sign in first." });
  await expect(first).resolves.toMatchObject({ kind: "signed_out" });
  expect(checks).toHaveLength(2);
  const current = cache.probe(agent, signal);
  checks[1].resolve(ready);
  expect(await Promise.all([second, shared, current])).toEqual([ready, ready, ready]);
  expect(checks).toHaveLength(2);
  expect(changes()).toBe(2);
  expect(cache.get(agent.id)).toBe(ready);
});

test("only changes visible in the model list notify subscribers", () => {
  const { cache, agent, changes } = setup();
  cache.set(agent.id, { kind: "unavailable", unavailableReason: "Not installed" });
  expect(changes()).toBe(0);
  cache.set(agent.id, { kind: "signed_out", unavailableReason: "Sign in." });
  cache.set(agent.id, { kind: "signed_out", unavailableReason: "Expired." });
  expect(changes()).toBe(1);
  cache.set(agent.id, ready);
  cache.set(agent.id, { kind: "ready", accounts: [], models: [{ name: "Mini", id: "m" }] });
  expect(changes()).toBe(2);
  cache.set(agent.id, { kind: "problem", unavailableReason: "Missing configuration" });
  expect(changes()).toBe(3);
});

test("closing the engine drops the pending result and prevents a queued check", async () => {
  const { cache, agent, shutdown, checks, changes } = setup();
  const { signal } = new AbortController();
  const first = cache.probe(agent, signal);
  const next = cache.probe(agent, signal, "next");
  shutdown.abort();
  checks[0].resolve(ready);
  await expect(first).resolves.toEqual(ready);
  await expect(next).rejects.toThrow("closing");
  expect(checks).toHaveLength(1);
  expect(changes()).toBe(0);
  expect(cache.get(agent.id)).toBeUndefined();
});
