// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test } from "vitest";
import { trackResources } from "./resource-balance.ts";
import type { ResourceBalance } from "./resource-balance.ts";

let balance: ResourceBalance;

beforeEach(() => {
  balance = trackResources();
});

afterEach(() => {
  balance.restore();
});

test("a watch whose stream fails is no longer held", async () => {
  const connection = balance.watching({
    watch: (): AsyncIterable<unknown> => ({
      [Symbol.asyncIterator]: () => ({
        next: () => Promise.reject(new Error("connection dropped")),
      }),
    }),
  });
  const watch = connection.watch()[Symbol.asyncIterator]();

  expect(balance.held().map((held) => held.kind)).toEqual(["watch"]);
  await expect(watch.next()).rejects.toThrow("connection dropped");
  balance.expectBalanced();
});

test("a listener added with a signal that has already aborted is never held", () => {
  const stop = new AbortController();

  stop.abort();
  window.addEventListener("resize", () => undefined, { signal: stop.signal });
  balance.expectBalanced();
});

test("a once listener taken off before it fires, then added and taken off again, is no longer held", () => {
  const listener = (): void => undefined;

  window.addEventListener("click", listener, { once: true });
  window.removeEventListener("click", listener);
  balance.expectBalanced();

  window.addEventListener("click", listener);
  window.dispatchEvent(new Event("click"));
  expect(balance.held().map((held) => held.kind)).toEqual(["window listener"]);

  window.removeEventListener("click", listener);
  balance.expectBalanced();
});

test("a once listener that fires is no longer held", () => {
  window.addEventListener("click", () => undefined, { once: true });
  window.dispatchEvent(new Event("click"));
  balance.expectBalanced();
});

test("a gauge holds what it reads above where it started", () => {
  let entries = 2;

  balance.gauge("cache entry", () => entries);
  entries = 3;
  expect(balance.held().map((held) => [held.kind, held.detail])).toEqual([
    ["cache entry", "1 more than at the start"],
  ]);

  entries = 2;
  balance.expectBalanced();
});
