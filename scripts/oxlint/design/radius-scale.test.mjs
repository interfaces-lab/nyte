import assert from "node:assert/strict";
import { before, test } from "node:test";
import { lintFixture } from "./lint-fixture.mjs";

let reports = [];

before(async () => {
  reports = await lintFixture("radius-scale", { "nyte-design/radius-scale": "error" });
});

const message = (style) => reports.find((entry) => entry.style === style)?.message ?? "";

await test("passes radius handles, component radius handles, 0, inherit, and calc() over handles", () => {
  assert.deepEqual(
    reports.map((entry) => entry.style).sort((first, second) => first.localeCompare(second)),
    [
      "circle",
      "conditionalRaw",
      "foreignInCalc",
      "longhand",
      "rawBetween",
      "rawInCalc",
      "rawLarge",
      "rawOnScale",
      "rawSmall",
      "rawString",
      "spaceAlone",
      "spaceOutsideCalc",
      "variable",
    ],
  );
});

for (const [style, fix] of [
  ["rawOnScale", "Use radius.control from @nyte-ai/ui/styles/schema.stylex"],
  ["rawSmall", "Use 0 or radius.indicator (4)"],
  ["rawBetween", "Use radius.control (8) or radius.card (12)"],
  ["rawLarge", "Use radius.surface (16), or radius.pill for a capsule"],
  ["longhand", '"borderEndEndRadius: 3"'],
  ["circle", "Use radius.pill"],
  ["spaceAlone", "is not a radius decision"],
  ["variable", "written in place"],
]) {
  await test(`names the way out on ${style}`, () => {
    assert.ok(
      message(style).includes(fix),
      `${JSON.stringify(message(style))} lacks ${JSON.stringify(fix)}`,
    );
  });
}
