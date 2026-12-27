import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { attachmentSize } from "../src/attachment-size.ts";

describe("attachmentSize", () => {
  it("keeps an image that has the limit's proportions inside it", () => {
    const shown = attachmentSize({ width: 800, height: 600 }, { width: 400, height: 300 });

    assert.deepEqual(shown, { width: 400, height: 300 });
  });
});
