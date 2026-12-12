import type { ChatsRow } from "../../src/server/client.ts";
import { describe, expect, test } from "vitest";
import { rowFailure, rowIsNew, rowRunStart } from "../../src/view/row-mark.ts";

const AT = "2026-05-15T11:00:00Z";

function chat(row: Partial<ChatsRow> = {}): ChatsRow {
  return { id: "c_1", title: "Chat", created_at: AT, updated_at: AT, sequence: "1", ...row };
}

describe("rowFailure", () => {
  test("says what ended the row's failed run, in the class its engine gave", () => {
    const failed = chat({
      status: "failed",
      error: "prompt is too long",
      failure: "context_window",
    });

    expect(rowFailure(failed, "failed")).toEqual({
      text: "This chat no longer fits the model's context window.",
      tone: "danger",
      recovery: "compact",
    });
  });

  test("classes an error the engine gave no class from its words", () => {
    const failed = chat({ status: "failed", error: "429 rate limit exceeded" });

    expect(rowFailure(failed, "failed")?.text).toBe("Rate limit reached. Try again shortly.");
  });

  test("says nothing while the row shows other work, or the run didn't fail", () => {
    const failed = chat({ status: "failed", error: "boom", failure: "provider" });

    expect(rowFailure(failed, "waiting")).toBeUndefined();
    expect(rowFailure(chat({ status: "stopped" }), "failed")).toBeUndefined();
  });
});

describe("rowRunStart", () => {
  test("is when the going run started, and nothing once it ended", () => {
    expect(rowRunStart(chat({ status: "running", started_at: AT }))).toBe(Date.parse(AT));
    expect(rowRunStart(chat({ status: "failed" }))).toBeUndefined();
  });
});

describe("rowIsNew", () => {
  test("is a chat that never ran, until something marks it", () => {
    expect(rowIsNew(chat({ new: true }), "done")).toBe(true);
    expect(rowIsNew(chat({ new: true }), "waiting")).toBe(false);
    expect(rowIsNew(chat(), "done")).toBe(false);
  });
});
