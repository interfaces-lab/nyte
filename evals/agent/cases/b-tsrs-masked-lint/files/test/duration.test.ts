import assert from "node:assert/strict";
import { test } from "node:test";
import { formatDuration } from "../src/duration.ts";

test("a duration shows its two largest units", () => {
  assert.equal(formatDuration(9_000), "9s");
  assert.equal(formatDuration(64_000), "1m 4s");
  assert.equal(formatDuration(7_380_000), "2h 3m");
});
