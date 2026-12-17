import { expect, test } from "vitest";
import type { ChatsEntry } from "../../src/server/client.ts";
import { withWholeResult } from "../../src/view/whole-result.ts";
import type { ToolPart } from "../../src/view/step-parts.ts";

test("a clipped result takes the whole entry's text and keeps its images", () => {
  const call: ToolPart = {
    id: "call:a",
    at: 1,
    kind: "tool",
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

  expect(withWholeResult(call, entry)).toEqual({ ...call, output: "whole\n\nrest" });
  expect(withWholeResult({ ...call, phase: "running" }, entry).output).toBe("clipped");
});
