import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { draftIndicator } from "../src/sidebar/draft-row.ts";

describe("draftIndicator", () => {
  it("shows a draft being written as a draft", () => {
    assert.equal(draftIndicator({ id: "a", status: "editing" }, undefined), "draft");
  });

  it("shows a draft with a row on the host as working", () => {
    assert.equal(draftIndicator({ id: "a", status: "starting" }, { draftId: "a" }), "working");
  });
});
