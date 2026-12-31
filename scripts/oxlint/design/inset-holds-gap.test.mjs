import assert from "node:assert/strict";
import { test } from "node:test";
import { lintFixture } from "./lint-fixture.mjs";

await test("a painted container pads at least its gap on the same axis", async () => {
  const reports = await lintFixture("inset-holds-gap", { "nyte-design/inset-holds-gap": "error" });

  assert.deepEqual(reports.map(({ style }) => style).sort(), [
    "conditionalGap",
    "namedTightRow",
    "tightColumn",
    "tightGrid",
    "tightRow",
  ]);
});
