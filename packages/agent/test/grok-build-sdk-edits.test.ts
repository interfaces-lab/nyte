import { describe, expect, test } from "vitest";
import { editSdk } from "../src/harness/grok-build-sdk-edits.ts";

const WRITES = '"partialToolCall"!==r.message.case||this.onInteractionUpdate?.(t,r)';
const ENDS = "this.backgroundRuns.delete(e),this.enqueueChildCompletion(e,o,t)";

describe("editSdk", () => {
  test("adds its code after the one place each edit names, and leaves the rest as it was", () => {
    const { source, missed } = editSdk(`a;${WRITES},b;${ENDS};c`);

    expect(missed).toEqual([]);
    expect(source).toMatch(/^a;.*\(t,r\),\(\(\)=>\{.*"tool-call-delta".*\}\)\(\),b;/u);
    expect(source).toMatch(/,b;.*\(e,o,t\),\(\(\)=>\{.*"task-ended".*\}\)\(\);c$/u);
  });

  test("an edit whose place is gone, or stands twice, is left out and named", () => {
    expect(editSdk(`a;${ENDS};c`)).toMatchObject({ missed: ["what a subagent writes"] });
    expect(editSdk(`${WRITES};${WRITES};${ENDS}`)).toMatchObject({
      missed: ["what a subagent writes"],
    });
    expect(editSdk("nothing of the SDK")).toEqual({
      source: "nothing of the SDK",
      missed: ["what a subagent writes", "when a background subagent ends"],
    });
  });
});
