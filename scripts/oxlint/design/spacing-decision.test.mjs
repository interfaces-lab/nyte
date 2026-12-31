import assert from "node:assert/strict";
import { before, test } from "node:test";
import { lintFixture } from "./lint-fixture.mjs";

let reports = [];

let proseReports = [];

before(async () => {
  reports = await lintFixture("spacing-decision", { "nyte-design/spacing-decision": "warn" });
  proseReports = await lintFixture("spacing-decision", {
    "nyte-design/spacing-decision": ["warn", { prose: true }],
  });
});

const styles = (entries) =>
  entries.map((entry) => entry.style).sort((first, second) => first.localeCompare(second));

const message = (style) => reports.find((entry) => entry.style === style)?.message ?? "";

await test("passes named decisions, component and app tokens, space.px, and nudging margins", () => {
  assert.deepEqual(styles(reports), [
    "conditionalGap",
    "namedMargin",
    "positiveCalcMargin",
    "pseudoGap",
    "rawBlock",
    "rawColumnGap",
    "rawGap",
    "rawGapOffDecision",
    "rawInCalc",
    "rawInline",
    "rawMargin",
    "rawShorthand",
  ]);
});

await test("a prose file keeps its margins and still names its gaps and paddings", () => {
  assert.deepEqual(
    styles(proseReports),
    styles(reports).filter((style) => !style.endsWith("Margin")),
  );
});

for (const [style, fix] of [
  ["rawGap", "At 8px that is gap.controls"],
  ["rawColumnGap", "At 6px that is gap.icon or gap.stack"],
  ["rawGapOffDecision", "No gap decision is 10px"],
  ["rawBlock", "At 4px that is inset.rowBlock"],
  ["rawInline", "At 8px that is inset.rowInline or inset.boxInline"],
  ["rawShorthand", "Write a block and an inline part"],
  ["rawInCalc", "No inset is 10px on this axis"],
  ["rawMargin", "Set the space as the parent's gap"],
  ["namedMargin", "A margin takes only space.px, space.s0_5"],
]) {
  await test(`names the way out on ${style}`, () => {
    assert.ok(
      message(style).includes(fix),
      `${JSON.stringify(message(style))} lacks ${JSON.stringify(fix)}`,
    );
  });
}
