import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { FilterToggleIcon, PanelToggleIcon } from "./out/primitives.js";

test("Elyx can distinguish an active filter and a collapsed panel from SVG alone", () => {
  for (const open of [false, true]) {
    const filter = renderToStaticMarkup(createElement(FilterToggleIcon, { open }));
    assert.equal(Array.from(filter.matchAll(/<path [^>]*transform="/gu)).length, open ? 2 : 0);
    for (const side of ["left", "right", "bottom"]) {
      const panel = renderToStaticMarkup(createElement(PanelToggleIcon, { side, visible: open }));
      assert.equal(/<rect [^>]*transform="/u.test(panel), !open, side);
    }
  }
});
