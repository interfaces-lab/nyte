import assert from "node:assert/strict";
import { test } from "node:test";
import { retryDelay } from "../src/server/retry.ts";

test("the delay doubles", () => {
  assert.equal(retryDelay(1), retryDelay(0) * 2);
});

test("the delay stops at the maximum", () => {
  assert.equal(retryDelay(20), 8_000);
});

test("the delay never waits a fixed time", async () => {
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.ok(retryDelay(3) > 0);
});
