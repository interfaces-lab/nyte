import type { ChatsStep } from "@nyte-ai/sdk/server";
import { expect, test } from "vitest";
import { stepMessages, toolClass } from "./work-to-messages.ts";

function tool(name: string, extra: Partial<ChatsStep> = {}): ChatsStep {
  return {
    key: `call:${name}`,
    entry: "entry_1",
    created_at: "2026-12-11T16:58:01.000Z",
    kind: "tool",
    name,
    ...extra,
  };
}

test.each<[string, ChatsStep, ReturnType<typeof toolClass>]>([
  [
    "the server's shell reads its command",
    tool("shell", { tool: { kind: "shell" }, input: { command: "pnpm test" } }),
    { kind: "shell", command: "pnpm test" },
  ],
  [
    "an old engine's bash keeps its description",
    tool("bash", { input: { command: "ls", description: "List the repo" } }),
    { kind: "shell", command: "ls", description: "List the repo" },
  ],
  [
    "an old engine's write is an edit of its path",
    tool("write", { input: { path: "src/a.ts", content: "x" } }),
    { kind: "edit", path: "src/a.ts" },
  ],
  [
    "a cut-short input falls back to the label",
    tool("edit", { tool: { kind: "edit" }, label: "edit src/b.ts" }),
    { kind: "edit", path: "src/b.ts" },
  ],
  [
    "an old create is a delegate that creates its child",
    tool("create", { label: "create: Restructure the plugins\nmore", child: "chat_child" }),
    { kind: "delegate", role: "create", title: "Restructure the plugins", child: "chat_child" },
  ],
  [
    "a background delegate creates; a blocking one is a task",
    tool("delegate", { tool: { kind: "delegate" }, input: { task: "Check", background: true } }),
    { kind: "delegate", role: "create", title: "Check", child: null },
  ],
  [
    "an MCP tool reads as its title in its server",
    tool("mcp_paper_get_screenshot", { tool: { kind: "other", extension: "mcp_paper" } }),
    { kind: "custom", label: "paper: get_screenshot" },
  ],
  ["an unknown tool keeps its name", tool("thread_list"), { kind: "custom", label: "thread_list" }],
])("%s", (_name, step, expected) => {
  expect(toolClass(step)).toEqual(expected);
});

test("a call left open by the owner's stop reads as stopped, and a clipped result is elided", () => {
  const [cut, clipped] = stepMessages({
    steps: [
      tool("shell", {
        tool: { kind: "shell" },
        input: { command: "sleep 60" },
        outcome: "unknown",
      }),
      tool("bash", { input: { command: "ls" }, result: "entry_2", outcome: "ok", clipped: 9000 }),
    ],
    live: [],
    answer: undefined,
    run: "stopped",
  });

  expect(cut?.partKind === "tool" && cut.state.phase === "settled" && cut.state.outcome).toEqual({
    kind: "stopped",
  });
  expect(clipped?.partKind === "tool" && [clipped.elided, clipped.result]).toEqual([
    true,
    "entry_2",
  ]);
});
