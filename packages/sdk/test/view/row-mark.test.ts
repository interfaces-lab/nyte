import type { ChatsRow } from "../../src/server/client.ts";
import { describe, expect, test } from "vitest";
import { taskStateForChat } from "../../src/view/format.ts";
import { backgroundByParent, rowFailure, rowMark } from "../../src/view/row-mark.ts";

const AT = "2026-05-15T11:00:00Z";

function chat(row: Partial<ChatsRow> = {}): ChatsRow {
  return { id: "c_1", title: "Chat", created_at: AT, updated_at: AT, sequence: "1", ...row };
}

describe("taskStateForChat", () => {
  test("a chat waits when something asked, not when messages wait in its inbox", () => {
    const queued = chat({ status: "running", waiting: 2 });

    expect(taskStateForChat(queued)).toBe("working");
    expect(taskStateForChat(chat({ status: "completed", waiting: 1 }))).toBe("done");
    expect(taskStateForChat(queued, new Set(["c_1"]))).toBe("waiting");
  });
});

describe("rowMark", () => {
  test("an idle chat works in the background while its subagent retries", () => {
    const background = backgroundByParent([
      chat({ id: "c_child", parent: "c_parent", status: "running", retrying: true }),
    ]);

    expect(rowMark("done", background.get("c_parent"))).toBe("background");
  });
});

describe("rowFailure", () => {
  test("says what ended the row's failed run, in the class its engine gave", () => {
    const failed = chat({
      status: "failed",
      error: "prompt is too long",
      failure: "context_window",
    });

    expect(rowFailure(failed, "failed")).toEqual({
      text: "This chat no longer fits the model's context window.",
      detail: "prompt is too long",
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
