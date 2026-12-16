import { expect, test } from "vitest";
import type { ChatsEntry } from "../../src/server/client.ts";
import { withWholeResult } from "../../src/view/whole-result.ts";
import type { ToolPartState } from "../../src/view/work-to-messages.ts";

test("a clipped result takes the whole entry's text and keeps its images", () => {
  const state: ToolPartState = {
    name: "shell",
    args: null,
    class: { kind: "shell", command: "ls" },
    phase: "ok",
    output: "clipped",
    images: [{ path: "/a.png", name: "a.png", mime: "image/png", size: 1 }],
    edits: [],
  };
  const entry: ChatsEntry = {
    id: "entry_a",
    number: 2,
    run: "run_a",
    created_at: "2026-12-11T16:58:00.000Z",
    message: {
      role: "tool",
      parts: [
        { type: "text", text: "whole" },
        { type: "text", text: "rest" },
      ],
    },
  };

  expect(withWholeResult(state, entry)).toEqual({ ...state, output: "whole\n\nrest" });
  expect(withWholeResult({ ...state, phase: "running" }, entry).output).toBe("clipped");
});
