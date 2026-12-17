import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { describe, test } from "node:test";

import { ICON_CONSUMERS, iconSet } from "./icons.mjs";
/* oxlint-disable nyte-code/no-cross-package-relative-imports, import/no-namespace -- this test covers the Lucide sets of two packages; neither is a package export, and it compares every export of each module */
import * as uiNames from "../packages/ui/src/icon-names.ts";
import * as uiLucide from "../packages/ui/src/glyphs/lucide.ts";
import { MOBILE_GLYPH_NAMES } from "../apps/ios/scripts/icon-set/names.mjs";
import * as mobileLucide from "../apps/ios/scripts/icon-set/lucide.mjs";
/* oxlint-enable nyte-code/no-cross-package-relative-imports, import/no-namespace */

// WARNING: each package pins its own React, and a glyph renders only with the React its Lucide imports.
function renderer(packageJson) {
  const require = createRequire(new URL(packageJson, import.meta.url));
  const { createElement } = require("react");
  const { renderToStaticMarkup } = require("react-dom/server");

  return (glyph) => renderToStaticMarkup(createElement(glyph, { size: 16 }));
}

const ui = renderer("../packages/ui/package.json");

const mobile = renderer("../apps/ios/package.json");

const names = [
  ...uiNames.ICON_NAMES.map((name) => ["ui", name, uiLucide.GLYPHS[name], ui]),
  ...uiNames.FILLED_ICON_NAMES.map((name) => ["ui filled", name, uiLucide.FILLED_GLYPHS[name], ui]),
  ...MOBILE_GLYPH_NAMES.map((name) => ["mobile", name, mobileLucide.glyphs[name], mobile]),
];

void describe(`every icon name has a Lucide glyph (${names.length} names)`, () => {
  for (const [source, name, glyph, render] of names) {
    void test(`${source}: ${name}`, () => {
      assert.equal(typeof glyph, "function", `${source} "${name}" has no Lucide glyph`);
      const markup = render(glyph);
      assert.match(markup, /^<svg[\s>]/u, `${source} "${name}" didn't render an <svg>`);
      assert.match(markup, /<(path|circle|rect|line|polyline|polygon|ellipse)\b/u);

      const strokedAtCentralWeight =
        !markup.includes("lucide") || markup.includes('stroke-width="1.5"');

      assert.ok(strokedAtCentralWeight, `${source} "${name}" isn't drawn at stroke 1.5`);
    });
  }
});

void describe("each Lucide set maps exactly its names", () => {
  const sets = [
    ["ui", uiNames.ICON_NAMES, uiLucide.GLYPHS],
    ["ui filled", uiNames.FILLED_ICON_NAMES, uiLucide.FILLED_GLYPHS],
    ["mobile", MOBILE_GLYPH_NAMES, mobileLucide.glyphs],
  ];

  for (const [source, expected, set] of sets) {
    void test(source, () => {
      const byName = (a, b) => a.localeCompare(b);
      assert.deepEqual(Object.keys(set).toSorted(byName), expected.slice().toSorted(byName));
    });
  }
});

void describe("icon switch", () => {
  void test("NYTE_ICONS=lucide wins even when Central is installed", () => {
    for (const { name } of ICON_CONSUMERS) {
      assert.equal(iconSet(name, { NYTE_ICONS: "lucide" }), "lucide");
    }
  });

  void test("NYTE_ICONS rejects anything but central or lucide", () => {
    assert.throws(() => iconSet("ui", { NYTE_ICONS: "feather" }), /central or lucide/u);
  });

  void test("NYTE_ICONS=central fails loudly without Central installed", (t) => {
    if (iconSet("ui", {}) === "central") {
      t.skip("Central Icons are installed here");

      return;
    }

    assert.throws(() => iconSet("ui", { NYTE_ICONS: "central" }), /CENTRAL_LICENSE_KEY/u);
  });
});
