import { writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";
import type { StoreUsage } from "@nyte-ai/sdk/server";
import type { AgentToolResult, AgentWriter } from "../src/agents/writer.ts";
import { grokView } from "../src/harness/grok-build-updates.ts";
import type { SessionEvents, SubagentEnd, SubagentStart } from "../src/harness/harness.ts";
import type { Json } from "../src/read.ts";
import { tempFolder } from "./agents.ts";

type Written =
  | { readonly kind: "text" | "thinking" | "compact"; readonly text: string }
  | { readonly kind: "tool"; readonly id: string; readonly name: string; readonly input?: Json }
  | { readonly kind: "output"; readonly id: string; readonly text: string }
  | { readonly kind: "result"; readonly id: string; readonly result: AgentToolResult }
  | { readonly kind: "usage"; readonly usage: StoreUsage };

function recordWriter(written: Written[] = []): AgentWriter & { readonly written: Written[] } {
  return {
    written,
    text: (text) => void written.push({ kind: "text", text }),
    thinking: (text) => void written.push({ kind: "thinking", text }),
    tool: (call) => void written.push({ kind: "tool", ...call }),
    toolOutput: (id, text) => void written.push({ kind: "output", id, text }),
    toolResult: (id, result) => void written.push({ kind: "result", id, result }),
    locate: async () => undefined,
    compact: (text) => void written.push({ kind: "compact", text }),
    usage: (usage) => void written.push({ kind: "usage", usage }),
    takeText: () => "",
    flush: async () => undefined,
    finish: async () => undefined,
  };
}

function recordEvents() {
  const started: { readonly id: string; readonly start: SubagentStart }[] = [];
  const ended: SubagentEnd[] = [];
  const writer = recordWriter();
  const events: SessionEvents = {
    subagent(id, start) {
      started.push({ id, start });

      return { writer, opened: Promise.resolve("chat_child"), end: (end) => void ended.push(end) };
    },
    background: () => undefined,
    commandEnded: () => undefined,
    limits: () => undefined,
    woke: () => undefined,
  };

  return { events, started, ended, child: writer.written };
}

const completed = (callId: string, toolCall: Json): Json => ({
  type: "tool-call-completed",
  callId,
  modelCallId: "m",
  toolCall,
});

describe("grokView", () => {
  test("writes text, thinking, a command's output and result, and the turn's usage", () => {
    const writer = recordWriter();
    const view = grokView({ writer, cwd: "/work" });
    const shell = { type: "shell", args: { command: "ls", workingDirectory: "sub" } };

    view.hear({ type: "thinking-delta", text: "Hmm." });
    view.hear({ type: "tool-call-started", callId: "s", modelCallId: "m", toolCall: shell });
    view.hear({ type: "shell-output-delta", event: { case: "stdout", value: { data: "a\n" } } });
    view.hear(
      completed("s", {
        ...shell,
        result: { status: "success", value: { exitCode: 2, stdout: "a\n", stderr: "oops" } },
      }),
    );
    view.hear({ type: "text-delta", text: "Done." });
    view.hear({
      type: "turn-ended",
      usage: { inputTokens: 5, outputTokens: 3, cacheReadTokens: 1, cacheWriteTokens: 0 },
    });

    expect(writer.written).toEqual([
      { kind: "thinking", text: "Hmm." },
      { kind: "tool", id: "s", name: "shell", input: { command: "ls", cwd: "/work/sub" } },
      { kind: "output", id: "s", text: "a\n" },
      { kind: "tool", id: "s", name: "shell", input: { command: "ls", cwd: "/work/sub" } },
      { kind: "result", id: "s", result: { text: "a\n\noops", outcome: "error" } },
      { kind: "text", text: "Done." },
      { kind: "usage", usage: { input: 5, output: 3, cache_read: 1, cache_write: 0 } },
    ]);
    expect(view.said).toBe(true);
  });

  test("a written, an edited and a deleted file carry what they held before and after", () => {
    const cwd = tempFolder();
    const writer = recordWriter();
    const view = grokView({ writer, cwd });
    const steps: [string, Json, () => void, Json][] = [
      [
        "w",
        { type: "write", args: { path: "a.txt", fileText: "fresh\n" } },
        () => writeFileSync(path.join(cwd, "a.txt"), "fresh\n"),
        {},
      ],
      [
        "e",
        { type: "edit", args: { path: "b.txt" } },
        () => writeFileSync(path.join(cwd, "b.txt"), "new\n"),
        { diffString: "@@ -1 +1 @@\n-old\n+new\n" },
      ],
      [
        "d",
        { type: "delete", args: { path: "c.txt" } },
        () => writeFileSync(path.join(cwd, "c.txt"), ""),
        {},
      ],
    ];

    writeFileSync(path.join(cwd, "c.txt"), "doomed\n");
    for (const [id, toolCall, act, value] of steps) {
      view.hear({ type: "tool-call-started", callId: id, modelCallId: "m", toolCall });
      act();
      view.hear(completed(id, { ...toolCall, result: { status: "success", value } }));
    }

    expect(
      writer.written.flatMap((entry) => (entry.kind === "result" ? [entry.result.edits] : [])),
    ).toEqual([
      [{ path: path.join(cwd, "a.txt"), new_text: "fresh\n" }],
      [{ path: path.join(cwd, "b.txt"), old_text: "old\n", new_text: "new\n" }],
      [{ path: path.join(cwd, "c.txt"), old_text: "doomed\n" }],
    ]);
  });

  test("todos become the plan, and an MCP call keeps its server in its name", () => {
    const writer = recordWriter();
    const view = grokView({ writer, cwd: "/" });

    view.hear(
      completed("t", {
        type: "updateTodos",
        args: { todos: [{ content: "Read", status: "inProgress" }] },
        result: { status: "success", value: {} },
      }),
    );
    view.hear(
      completed("n", {
        type: "mcp",
        args: { providerIdentifier: "nyte", toolName: "delegate", args: { task: "x" } },
        result: {
          status: "success",
          value: { content: [{ text: { text: "ok" } }], isError: false },
        },
      }),
    );

    expect(writer.written).toEqual([
      {
        kind: "tool",
        id: "t",
        name: "update_plan",
        input: { plan: [{ step: "Read", status: "in_progress" }] },
      },
      { kind: "result", id: "t", result: { text: "Plan updated", outcome: "ok" } },
      { kind: "tool", id: "n", name: "mcp__nyte__delegate", input: { task: "x" } },
      { kind: "result", id: "n", result: { text: "ok", outcome: "ok" } },
    ]);
  });

  test("a Task subagent works in a chat of its own, and its report answers the call", async () => {
    const writer = recordWriter();
    const { events, started, ended, child } = recordEvents();
    const view = grokView({ writer, cwd: "/", events });
    const task = { type: "task", args: { description: "Scout", prompt: "Look", model: "fast" } };

    view.hear({ type: "partial-tool-call", callId: "k", modelCallId: "m", toolCall: task });
    view.hear({ type: "tool-call-started", callId: "k", modelCallId: "m", toolCall: task });
    view.hear({
      type: "tool-call-delta",
      callId: "k",
      taskUpdate: { type: "text-delta", text: "On it." },
    });
    view.hear(
      completed("k", {
        ...task,
        result: {
          status: "success",
          value: {
            isBackground: false,
            conversationSteps: [{ assistantMessage: { text: "Found it." } }],
          },
        },
      }),
    );

    expect(started).toEqual([
      {
        id: "k",
        start: { call: "k", title: "Scout", task: "Look", model: "fast", background: false },
      },
    ]);
    expect(child).toEqual([{ kind: "text", text: "On it." }]);
    expect(ended).toEqual([{ told: true }]);
    const result = writer.written.find((entry) => entry.kind === "result");

    expect(result).toMatchObject({ id: "k", result: { text: "Found it.", outcome: "ok" } });
    expect(result?.kind === "result" ? await result.result.child : undefined).toBe("chat_child");
  });

  test("a Task subagent that goes to the background keeps its chat until the run that waits for it finishes", () => {
    const writer = recordWriter();
    const { events, ended, child } = recordEvents();
    const view = grokView({ writer, cwd: "/", events });
    const task = { type: "task", args: { description: "Scout", prompt: "Look" } };
    const read = { type: "read", args: { path: "a.txt" } };

    view.hear({ type: "tool-call-started", callId: "k", modelCallId: "m", toolCall: task });
    view.hear(
      completed("k", {
        ...task,
        result: { status: "success", value: { isBackground: true, agentId: "a" } },
      }),
    );

    expect(ended).toEqual([]);
    expect(writer.written.at(-1)).toMatchObject({
      id: "k",
      result: { text: "Working in the background.", outcome: "ok" },
    });

    view.hear({
      type: "tool-call-delta",
      callId: "k",
      taskUpdate: { type: "tool-call-started", callId: "r", modelCallId: "m", toolCall: read },
    });

    expect(child).toEqual([{ kind: "tool", id: "r", name: "read", input: { path: "/a.txt" } }]);

    view.settleBackground();
    view.end("The turn ended.");

    expect(ended).toEqual([{ told: true }]);
  });

  test("a background Task subagent ends when the SDK says so, named by its call or by its own ID", () => {
    const { events, ended, child } = recordEvents();
    const view = grokView({ writer: recordWriter(), cwd: "/", events });
    const task = { type: "task", args: { description: "Scout", prompt: "Look" } };
    const value = { isBackground: true, agentId: "agent-b" };

    view.hear({ type: "tool-call-started", callId: "a", modelCallId: "m", toolCall: task });
    view.hear({ type: "task-ended", callId: "a", agentId: "agent-a" });
    expect(ended).toEqual([]);

    view.hear(completed("a", { ...task, result: { status: "success", value: {} } }));
    view.hear({ type: "tool-call-started", callId: "b", modelCallId: "m", toolCall: task });
    view.hear(completed("b", { ...task, result: { status: "success", value } }));
    view.hear({
      type: "tool-call-delta",
      callId: "an earlier call",
      agentId: "agent-b",
      taskUpdate: { type: "thinking-delta", text: "Hm." },
    });
    view.hear({ type: "task-ended", agentId: "agent-b", error: "It was stopped." });
    view.settleBackground();

    expect(child).toEqual([{ kind: "thinking", text: "Hm." }]);
    expect(ended).toEqual([{ told: true }, { error: "It was stopped.", told: true }]);
  });

  test("a turn that ends early fails the subagents still working, in the background too", () => {
    const { events, ended } = recordEvents();
    const view = grokView({ writer: recordWriter(), cwd: "/", events });
    const task = { type: "task", args: { description: "Scout", prompt: "Look" } };

    view.hear({ type: "tool-call-started", callId: "f", modelCallId: "m", toolCall: task });
    view.hear({ type: "tool-call-started", callId: "b", modelCallId: "m", toolCall: task });
    view.hear(
      completed("b", { ...task, result: { status: "success", value: { isBackground: true } } }),
    );
    view.end("The turn ended.");

    expect(ended).toEqual([
      { error: "The turn ended.", told: true },
      { error: "The turn ended.", told: true },
    ]);
  });

  test("a compaction the agent does by itself shows and leaves its summary", () => {
    const writer = recordWriter();
    const shown: string[] = [];
    const view = grokView({ writer, cwd: "/", progress: (_item, kind) => void shown.push(kind) });

    view.hear({ type: "summary-started" });
    view.hear({ type: "summary", summary: "We built it." });

    expect(shown).toEqual(["compaction"]);
    expect(writer.written).toEqual([{ kind: "compact", text: "We built it." }]);
  });
});
