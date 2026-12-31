import assert from "node:assert/strict";
import { before, test } from "node:test";
import { lintFixture } from "./lint-fixture.mjs";

let reports = [];

before(async () => {
  reports = await lintFixture("color-role-property", {
    "nyte-design/color-role-property": "error",
  });
});

const message = (style) => reports.find((entry) => entry.style === style)?.message ?? "";

await test("passes the family made for each property, keywords, and marks", () => {
  assert.deepEqual(
    reports.map((entry) => entry.style).sort((first, second) => first.localeCompare(second)),
    [
      "chosen",
      "fillOnContent",
      "fillOnStroke",
      "inkOnFill",
      "inkOnStroke",
      "inkVariant",
      "mixedOnContent",
      "modifier",
      "rawVariable",
      "roundCard",
      "shorthandOnContent",
      "strokeDot",
      "strokeOnContent",
      "strokeOnFill",
    ],
  );
});

for (const [style, fix] of [
  ["inkOnFill", '"color" takes a content role'],
  ["inkOnFill", "role.fillTertiary is a fill role"],
  ["strokeOnContent", '"borderColor" takes a stroke role'],
  ["shorthandOnContent", "role.contentAccent is a content role"],
  ["fillOnContent", '"backgroundColor" takes a bg, fill, material, layer, or button role'],
  ["fillOnContent", "A mark is the exception"],
  ["rawVariable", "role.contentPrimary is a content role"],
]) {
  await test(`names the way out on ${style}: ${fix}`, () => {
    assert.ok(
      message(style).includes(fix),
      `${JSON.stringify(message(style))} lacks ${JSON.stringify(fix)}`,
    );
  });
}
