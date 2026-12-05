import { describe, expect, it } from "vitest";
import { clearedDraft, returnedDraft } from "../src/answers/send-answer.ts";

describe("clearedDraft", () => {
  it("empties the draft that was sent", () => {
    expect(clearedDraft("Fix the build", "Fix the build")).toBe("");
  });

  it("keeps what was typed after the sent text while it was sending", () => {
    expect(clearedDraft("Fix the build\nand the tests", "Fix the build")).toBe("and the tests");
  });

  it("leaves a draft that was edited before the host took it", () => {
    expect(clearedDraft("Fix the tests", "Fix the build")).toBe("Fix the tests");
  });

  it("keeps the whole draft when only attachments were sent", () => {
    expect(clearedDraft("Next question", "")).toBe("Next question");
  });

  it("puts a refused message back ahead of what was typed after it", () => {
    const typed = clearedDraft("Fix the build\nand the tests", "Fix the build");

    expect(returnedDraft(typed, "Fix the build")).toBe("Fix the build\n\nand the tests");
  });
});
