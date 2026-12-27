import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { convertCall } from "./replay-tools.ts";
import { toMessages } from "./replay.ts";
import type { Entry } from "./replay.ts";

const at = "2026-12-01T00:00:00Z";
const text = (words: string) => ({ type: "text", text: words }) as const;
const bash = (id: string) =>
  ({ type: "tool_call", id, name: "bash", input: { command: "ls", timeout: 5 } }) as const;
const result = (call: string, words: string): Entry => ({
  at,
  role: "tool",
  call,
  name: "bash",
  outcome: "ok",
  parts: [text(words)],
});

void describe("toMessages", () => {
  void test("roles alternate, and results follow the calls they answer", () => {
    const messages = toMessages([
      { at, role: "user", parts: [text("go")] },
      { at, role: "assistant", parts: [{ type: "thinking" }, text("looking"), bash("a|1")] },
      result("a|1", "file"),
      { at, role: "assistant", parts: [text("done")] },
    ]);
    assert.deepEqual(
      messages.map(({ role, content }) => [role, content]),
      [
        ["user", [text("go")]],
        [
          "assistant",
          [
            text("looking"),
            {
              type: "tool_use",
              id: "a_1",
              name: "mcp__nyte__shell",
              input: { command: "ls", cwd: undefined, background: undefined },
            },
          ],
        ],
        [
          "user",
          [{ type: "tool_result", tool_use_id: "a_1", content: [text("file")], is_error: false }],
        ],
        ["assistant", [text("done")]],
      ],
    );
  });

  void test("an unanswered call gets a result, and a result without a call is dropped", () => {
    const messages = toMessages([
      result("gone", "orphan"),
      { at, role: "assistant", parts: [bash("a")] },
      { at, role: "user", parts: [text("stop")] },
    ]);
    assert.deepEqual(
      messages.map(({ role, content }) => [role, content.map(({ type }) => type)]),
      [
        ["assistant", ["tool_use"]],
        ["user", ["tool_result", "text"]],
      ],
    );
  });

  void test("a long result keeps its start and end", () => {
    const [, answer] = toMessages([
      { at, role: "assistant", parts: [bash("a")] },
      result("a", `first${"x".repeat(100_000)}last`),
    ]);
    const written = JSON.stringify(answer?.content);
    assert.ok(written.includes("first") && written.includes("last"));
    assert.ok(written.length < 22_000);
  });
});

void describe("convertCall", () => {
  void test("gives old calls today's names and fields", () => {
    const edits = [{ oldText: "a", newText: "b" }];
    assert.deepEqual(convertCall("edit", { path: "f", edits }), {
      name: "mcp__nyte__Edit",
      input: { path: "f", old: "a", new: "b" },
    });
    assert.deepEqual(convertCall("await", { session: "chat_1", timeout: 9 }), {
      name: "mcp__nyte__await",
      input: { chat: "chat_1", timeout: 9 },
    });
    assert.deepEqual(convertCall("web.search", { query: "q" }), {
      name: "mcp__nyte__web_search",
      input: { query: "q" },
    });
  });
});
