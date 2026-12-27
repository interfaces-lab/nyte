import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { Model } from "../src/catalog.ts";
import { loadCatalog } from "../src/load.ts";
import { pickerLines, spinnerLimit } from "../src/picker.ts";
import { withDefaults } from "../src/settings.ts";
import { loadingText } from "../src/status.ts";

const models: readonly Model[] = [
  { id: "a", name: "Alpha", provider: "Test", hidden: false },
  { id: "b", name: "Bravo", provider: "Test", hidden: false },
  { id: "c", name: "Charlie", provider: "Other", hidden: true },
];

describe("picker", () => {
  it("groups what the catalog offers", () => {
    const state = { models, options: withDefaults({ wait: 2_000 }), query: "" };
    assert.deepEqual(pickerLines(state), ["Test", "  Alpha", "  Bravo"]);
    assert.equal(spinnerLimit(state), "2 s");
  });

  it("keeps what matches the query", () => {
    const state = { models, options: withDefaults({ wait: 2_000 }), query: "brav" };
    assert.deepEqual(pickerLines(state), ["Test", "  Bravo"]);
  });
});

describe("loading", () => {
  it("hands the fetch a signal", async () => {
    const loaded = await loadCatalog(
      async (signal) => {
        assert.equal(signal.aborted, false);
        return models;
      },
      withDefaults({ wait: 1_000 }),
    );
    assert.equal(loaded.length, 3);
  });

  it("says when it stops", () => {
    assert.equal(
      loadingText(withDefaults({ wait: 4_000 }), 3_000),
      "Still loading, stops after 4 s",
    );
  });
});
