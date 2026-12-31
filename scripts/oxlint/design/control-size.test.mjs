import assert from "node:assert/strict";
import { test } from "node:test";
import { lintFixture } from "./lint-fixture.mjs";

await test("control sizes and touch sizes come from tokens", async () => {
  const reports = await lintFixture("control-size", {
    "nyte-design/control-size": "error",
    "nyte-design/touch-in-tokens": "error",
  });

  assert.deepEqual(reports.map(({ style, code }) => `${style} ${code}`).sort(), [
    "handSized nyte-design(control-size)",
    "handSizedGlyph nyte-design(control-size)",
    "handSizedGlyph nyte-design(control-size)",
    "touchFork nyte-design(control-size)",
    "touchFork nyte-design(touch-in-tokens)",
    "touchGap nyte-design(touch-in-tokens)",
  ]);
});
