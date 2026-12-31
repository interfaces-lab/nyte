import assert from "node:assert/strict";
import { test } from "node:test";
import { lintFixture } from "./lint-fixture.mjs";

await test("type size, line height and tracking come only from text presets", async () => {
  const reports = await lintFixture("text-preset", { "nyte-design/text-preset": "error" });

  assert.deepEqual(
    reports.map(({ style, message }) => `${style} ${message.split('"')[1]}`).sort(),
    [
      "conditional fontSize",
      "dynamic lineHeight",
      "handPair fontSize",
      "handPair lineHeight",
      "otherVariable lineHeight",
      "shorthand font",
      "tracking letterSpacing",
    ],
  );
  assert.match(reports[0].message, /props\(text\.sm, styles\.label\)/);
});
