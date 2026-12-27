import assert from "node:assert/strict";
import { it } from "node:test";

import { withoutDuplicates } from "../src/duplicates.ts";
import { readRow } from "../src/rows.ts";

it("reads a payment", () => {
  assert.deepEqual(readRow("2026-12-01,Corner Shop,-12.50"), {
    date: "2026-12-01",
    payee: "Corner Shop",
    cents: -1250,
  });
});

it("drops a repeated row", () => {
  const row = { date: "2026-12-01", payee: "Corner Shop", cents: -1250 };
  assert.equal(withoutDuplicates([row, { ...row }]).length, 1);
});
