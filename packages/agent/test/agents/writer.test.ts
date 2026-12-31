import { expect, test, vi } from "vitest";
import type { ChatsEntry, ChatsMessage, ChatsPart } from "@nyte-ai/sdk/server";
import { agentWriter } from "../../src/agents/writer.ts";
import type { AgentWriterTurn } from "../../src/agents/writer.ts";

function serverTurn(): { readonly turn: AgentWriterTurn; readonly written: string[] } {
  const written: string[] = [];
  const open = new Set<string>();
  let number = 1;
  const land = (message: ChatsMessage): Promise<ChatsEntry> => {
    number += 1;

    return Promise.resolve({
      id: `entry_${number}`,
      number,
      run: "run_1",
      created_at: "",
      message,
    });
  };
  const refuseOpen = (method: string): void => {
    if (open.size > 0) throw new Error(`${method} refused: a call is open`);
  };
  const describe = (part: ChatsPart): string =>
    part.type === "tool_call" ? `call ${part.id ?? ""}` : `${part.type} ${part.text ?? ""}`;

  return {
    written,
    turn: {
      progress: () => undefined,
      append(parts) {
        refuseOpen("runs.append");
        for (const part of parts) if (part.type === "tool_call") open.add(part.id ?? "");
        written.push(`append [${parts.map(describe).join(" | ")}]`);

        return land({ role: "assistant", parts });
      },
      result(result) {
        open.delete(result.call);
        written.push(`result ${result.call}`);

        return land({ role: "tool", parts: [{ type: "text", text: result.text }] });
      },
      spend(usage) {
        written.push(`spend ${JSON.stringify(usage)}`);

        return Promise.resolve();
      },
      compact(summary) {
        refuseOpen("runs.compact");
        written.push(`compact ${summary}`);

        return land({ role: "compaction", parts: [{ type: "text", text: summary }] });
      },
    },
  };
}

test("a compaction lands where the agent made it, before the text it wrote after, even while a call runs", async () => {
  const { turn, written } = serverTurn();
  const writer = agentWriter(turn);

  writer.text("Starting the dev server.");
  writer.tool({ id: "call_1", name: "shell", input: { command: "pnpm dev" } });
  writer.compact("The summary.");
  writer.text("Here is the final answer.");
  writer.toolResult("call_1", { text: "ready" });
  await writer.finish();

  expect(written).toEqual([
    "append [text Starting the dev server.]",
    "compact The summary.",
    "append [text Here is the final answer. | call call_1]",
    "result call_1",
  ]);
});

test("a tool call from the agent is matched to the call it says it made, though it says so late", async () => {
  const { turn } = serverTurn();
  const writer = agentWriter(turn, {
    tools: { names: new Set(["delegate"]), takeEdits: () => [] },
  });
  const calls = (id: string, task: string): void =>
    writer.tool({ id, name: "mcp__nyte__delegate", input: { task } });

  calls("call_1", "one");
  calls("call_2", "two");
  calls("call_3", "two");

  expect(await writer.locate("delegate", { task: "two" })).toEqual({ kind: "call", id: "call_2" });
  expect(await writer.locate("delegate", { task: "two" })).toEqual({ kind: "call", id: "call_3" });
  expect(await writer.locate("delegate", { task: "one" })).toEqual({ kind: "call", id: "call_1" });

  const late = writer.locate("delegate", { task: "late" });

  calls("call_4", "late");
  expect(await late).toEqual({ kind: "call", id: "call_4" });
});

test("usage an agent reports after its last tool result still reaches the run, when it writes nothing more", async () => {
  const { turn, written } = serverTurn();
  const writer = agentWriter(turn);

  writer.tool({ id: "call_1", name: "shell", input: { command: "ls" } });
  writer.toolResult("call_1", { text: "a.txt" });
  writer.usage({ input: 10, cost: 0.5 });
  await writer.finish();

  expect(written).toEqual([
    "append [call call_1]",
    "result call_1",
    'spend {"input":10,"cost":0.5}',
  ]);
});

test("a reordered input is the same tool update, but a changed argument is progress", async () => {
  const { turn } = serverTurn();
  const updates: unknown[] = [];
  const writer = agentWriter({
    ...turn,
    progress: (_id, _kind, _text, tool) => updates.push(tool),
  });
  writer.tool({ id: "call_1", name: "read", input: { path: "a", range: { start: 1, end: 2 } } });
  writer.tool({ id: "call_1", name: "read", input: { range: { end: 2, start: 1 }, path: "a" } });
  writer.tool({ id: "call_1", name: "read", input: { path: "a", range: { start: 1, end: 3 } } });
  writer.toolResult("call_1", { text: "done" });
  await writer.finish();

  expect(updates).toEqual([
    { name: "read", input: { path: "a", range: { start: 1, end: 2 } } },
    { name: "read", input: { path: "a", range: { start: 1, end: 3 } } },
  ]);
});

test("a waiting tool can match a call that finishes in the same update", async () => {
  const { turn } = serverTurn();
  const writer = agentWriter(turn);
  const place = writer.locate("read", { path: "a" });
  writer.tool({ id: "call_1", name: "read", input: { path: "a" } });
  writer.toolResult("call_1", { text: "done" });
  await writer.finish();
  await expect(place).resolves.toEqual({ kind: "call", id: "call_1" });
});

test("waiting for a tool ends on its deadline or when the writer finishes", async () => {
  vi.useFakeTimers();
  try {
    const writer = agentWriter(serverTurn().turn);
    const missing = writer.locate("read", {});
    await vi.advanceTimersByTimeAsync(1000);
    await expect(missing).resolves.toBeUndefined();

    const pending = writer.locate("read", {});
    await writer.finish();
    expect(vi.getTimerCount()).toBe(0);
    await expect(pending).resolves.toBeUndefined();
  } finally {
    vi.useRealTimers();
  }
});

test("a nested tool belongs to the most recent open codemode call", async () => {
  const writer = agentWriter(serverTurn().turn);
  writer.tool({ id: "outer", name: "codemode" });
  writer.tool({ id: "inner", name: "codemode" });
  await expect(writer.locate("read", {})).resolves.toEqual({ kind: "parent", id: "inner" });
  writer.toolResult("inner", { text: "done" });
  await expect(writer.locate("read", {})).resolves.toEqual({ kind: "parent", id: "outer" });
  await writer.finish();
});
