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

void describe("icon switch", () => {
  void test("a consumer uses Central exactly when its package resolves every Central set", () => {
    for (const consumer of ICON_CONSUMERS) {
      const require = createRequire(
        new URL(`../${consumer.package}/package.json`, import.meta.url),
      );

      const resolves = consumer.central.every((alias) => {
        try {
          require.resolve(alias);

          return true;
        } catch {
          return false;
        }
      });

      assert.equal(iconSet(consumer.name, {}), resolves ? "central" : "lucide", consumer.name);
    }
  });

  void test("@nyte-ai/ui declares no Central set, so the published package asks for none", () => {
    const manifest = createRequire(import.meta.url)("../packages/ui/package.json");

    for (const field of ["dependencies", "optionalDependencies", "peerDependencies"]) {
      for (const spec of Object.values(manifest[field] ?? {})) {
        assert.doesNotMatch(spec, /central-icons/u, `${field} names ${spec}`);
      }
    }
  });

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
