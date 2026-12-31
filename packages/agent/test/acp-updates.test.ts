import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { expect, test } from "vitest";
import type { AgentWriter } from "../src/agents/writer.ts";
import type { AcpAgent } from "../src/acp/agents.ts";
import type { SessionUpdate } from "../src/acp/protocol.ts";
import { TERMINAL_OUTPUT_LIMIT, createTurnUpdateTracker } from "../src/acp/updates.ts";
import type { TurnSink } from "../src/harness/harness.ts";

const AGENT: AcpAgent = { id: "test-acp", name: "Test ACP", command: "true", args: [] };

type Written =
  | { readonly type: "text" | "thinking"; readonly text: string }
  | { readonly type: "tool"; readonly id: string; readonly name: string }
  | { readonly type: "output"; readonly id: string; readonly text: string }
  | { readonly type: "result"; readonly id: string; readonly text: string };

function track(writes?: Written[]): ReturnType<typeof createTurnUpdateTracker> {
  const writer: AgentWriter = {
    text: (text) => void writes?.push({ type: "text", text }),
    thinking: (text) => void writes?.push({ type: "thinking", text }),
    tool: (call) => void writes?.push({ type: "tool", id: call.id, name: call.name }),
    toolOutput: (id, text) => void writes?.push({ type: "output", id, text }),
    toolResult: (id, result) => void writes?.push({ type: "result", id, text: result.text }),
    locate: () => Promise.resolve(undefined),
    compact: () => undefined,
    usage: () => undefined,
    takeText: () => "",
    flush: async () => undefined,
    finish: async () => undefined,
  };
  const sink: TurnSink = {
    writer,
    ask: () => Promise.reject(new Error("The tracker never asks.")),
    askQuestions: () => Promise.reject(new Error("The tracker never asks.")),
    retrying: () => undefined,
    reportJob: () => undefined,
    progress: () => undefined,
  };

  return createTurnUpdateTracker(AGENT, sink);
}

function chunk(length: number, seed: number): string {
  const bytes = Buffer.alloc(length, 65 + (seed % 26));

  bytes.write(String(seed), 0);

  return bytes.toString("utf8");
}

function callable(value: unknown): value is () => void {
  return typeof value === "function";
}

function collectGarbage(): () => void {
  setFlagsFromString("--expose-gc");
  const gc: unknown = runInNewContext("gc");

  if (!callable(gc)) throw new Error("V8 didn't expose gc.");

  return () => {
    gc();
    gc();
  };
}

function settleLargeWork(
  tracker: ReturnType<typeof createTurnUpdateTracker>,
  watched: WeakRef<object>[],
): void {
  const handle = (update: SessionUpdate): void => tracker.handleUpdate(update);

  for (let i = 0; i < 1000; i++) {
    handle({ type: "terminal_output", terminalId: "term-1", data: chunk(20 * 1024, i) });
  }
  handle({ type: "terminal", terminal: { terminalId: "term-1", exit: { code: 0 } } });

  for (let i = 0; i < 200; i++) {
    const id = `call-${i}`;
    const input = { command: chunk(10 * 1024, i) };
    const output = { stdout: chunk(100 * 1024, i + 10_000) };
    const content = [{ type: "text" as const, text: chunk(100 * 1024, i + 20_000) }];

    watched.push(new WeakRef(input), new WeakRef(output), new WeakRef(content));
    handle({
      type: "tool",
      call: { id, started: true, kind: "execute", status: "in_progress", rawInput: input },
    });
    handle({
      type: "tool",
      call: { id, started: false, status: "completed", content, rawOutput: output },
    });
  }

  for (let message = 0; message < 50; message++) {
    for (let part = 0; part < 20; part++) {
      handle({ type: "text", messageId: `msg-${message}`, text: chunk(10 * 1024, part) });
    }
  }
}

test("settled terminals, completed calls and superseded messages let their text go", async () => {
  const gc = collectGarbage();
  const tracker = track();
  const watched: WeakRef<object>[] = [];

  gc();
  const before = process.memoryUsage().heapUsed;

  settleLargeWork(tracker, watched);
  expect(tracker.hasActiveWork()).toBe(false);
  await new Promise((resolve) => setImmediate(resolve));
  gc();
  const retained = process.memoryUsage().heapUsed - before;

  expect(retained).toBeLessThan(8 * 1024 * 1024);
  expect(watched.filter((ref) => ref.deref() !== undefined)).toHaveLength(0);
});

test("a terminal keeps the tail of its output and streams what comes after the cap", () => {
  const writes: Written[] = [];
  const tracker = track(writes);
  const first = "a".repeat(TERMINAL_OUTPUT_LIMIT - 10);
  const second = "b".repeat(30);
  const third = "c".repeat(3 * TERMINAL_OUTPUT_LIMIT);
  const late = "after the cap";

  tracker.handleUpdate({ type: "terminal", terminal: { terminalId: "t", command: "build" } });
  for (const data of [first, second, third, late]) {
    tracker.handleUpdate({ type: "terminal_output", terminalId: "t", data });
  }
  tracker.handleUpdate({ type: "terminal", terminal: { terminalId: "t", exit: { code: 0 } } });

  const streamed = writes.flatMap((write) => (write.type === "output" ? [write.text] : []));
  const result = writes.find((write) => write.type === "result");

  expect(streamed).toEqual([first, second, third, late]);
  expect(result?.text).toHaveLength(TERMINAL_OUTPUT_LIMIT);
  expect(result?.text.endsWith(`c${late}`)).toBe(true);
  expect(tracker.hasActiveWork()).toBe(false);

  const settled = writes.length;

  tracker.handleUpdate({ type: "terminal_output", terminalId: "t", data: "too late" });
  expect(writes).toHaveLength(settled);
});

test("a full copy of a capped terminal's output streams only what is new", () => {
  const writes: Written[] = [];
  const tracker = track(writes);
  const head = "x".repeat(3 * TERMINAL_OUTPUT_LIMIT);

  tracker.handleUpdate({ type: "terminal", terminal: { terminalId: "t", command: "make" } });
  tracker.handleUpdate({ type: "terminal_output", terminalId: "t", data: head });
  tracker.handleUpdate({ type: "terminal", terminal: { terminalId: "t", output: `${head}done` } });
  tracker.handleUpdate({ type: "terminal", terminal: { terminalId: "t", output: `${head}done` } });
  tracker.handleUpdate({ type: "terminal", terminal: { terminalId: "t", output: `${head}DONE!` } });

  expect(writes.filter((write) => write.type === "output").map((write) => write.text)).toEqual([
    head,
    "done",
  ]);
});

test("a terminal that settles before its call completes still gives the call its output", () => {
  const writes: Written[] = [];
  const tracker = track(writes);
  const output = `${"z".repeat(TERMINAL_OUTPUT_LIMIT)}tail\n`;

  tracker.handleUpdate({
    type: "tool",
    call: {
      id: "run",
      started: true,
      kind: "execute",
      status: "in_progress",
      rawInput: { command: "ls" },
    },
  });
  tracker.handleUpdate({ type: "terminal", terminal: { terminalId: "t", command: "ls" } });
  tracker.handleUpdate({ type: "terminal_output", terminalId: "t", data: output });
  tracker.handleUpdate({
    type: "tool_chunk",
    id: "run",
    content: [{ type: "terminal", terminalId: "t" }],
  });
  tracker.handleUpdate({ type: "terminal", terminal: { terminalId: "t", exit: { code: 0 } } });
  expect(tracker.hasActiveWork()).toBe(true);
  tracker.handleUpdate({ type: "tool", call: { id: "run", started: false, status: "completed" } });

  const results = writes.flatMap((write) =>
    write.type === "result" && write.id === "run" ? [write.text] : [],
  );

  expect(writes.find((write) => write.type === "output")).toEqual({
    type: "output",
    id: "run",
    text: output.slice(-TERMINAL_OUTPUT_LIMIT),
  });
  expect(results).toEqual([output.slice(-TERMINAL_OUTPUT_LIMIT)]);
  expect(tracker.hasActiveWork()).toBe(false);
});

test("a late update to a completed call writes nothing and starts no work", () => {
  const writes: Written[] = [];
  const tracker = track(writes);

  tracker.handleUpdate({
    type: "tool",
    call: {
      id: "read",
      started: true,
      kind: "read",
      status: "in_progress",
      rawInput: { path: "a.txt" },
    },
  });
  tracker.handleUpdate({
    type: "tool",
    call: {
      id: "read",
      started: false,
      status: "completed",
      content: [{ type: "text", text: "contents" }],
    },
  });
  const done = writes.length;

  tracker.handleUpdate({
    type: "tool",
    call: {
      id: "read",
      started: false,
      status: "in_progress",
      content: [{ type: "text", text: "again" }],
    },
  });
  tracker.handleUpdate({
    type: "tool_chunk",
    id: "read",
    content: [{ type: "text", text: "more" }],
  });
  tracker.handleUpdate({ type: "tool", call: { id: "read", started: false, status: "failed" } });

  expect(writes).toHaveLength(done);
  expect(writes.filter((write) => write.type === "result")).toEqual([
    { type: "result", id: "read", text: "contents" },
  ]);
  expect(tracker.hasActiveWork()).toBe(false);
});

test("a native question that failed after the owner answered keeps the failure", () => {
  const writes: Written[] = [];
  const tracker = track(writes);
  tracker.handleUpdate({
    type: "tool",
    call: { id: "ask", name: "ask_question", started: true, status: "in_progress" },
  });
  tracker.recordQuestion("ask", [{ question: "Which branch?" }], [["main"]]);
  tracker.handleUpdate({
    type: "tool",
    call: { id: "ask", started: false, status: "failed", rawOutput: "Agent rejected the answer" },
  });
  expect(writes.filter((write) => write.type === "result")).toEqual([
    { type: "result", id: "ask", text: "Agent rejected the answer" },
  ]);
  expect(tracker.hasActiveWork()).toBe(false);
});

test("an answered question without a tool update lands before the next reply", () => {
  const writes: Written[] = [];
  const tracker = track(writes);
  tracker.handleUpdate({
    type: "tool",
    call: { id: "ask", name: "ask_question", started: true, status: "in_progress" },
  });
  tracker.recordQuestion("ask", [{ question: "Which branch?" }], [["main"]]);
  tracker.handleUpdate({ type: "text", text: "Done." });
  expect(writes.slice(-2)).toEqual([
    { type: "result", id: "ask", text: "Which branch?: main" },
    { type: "text", text: "Done." },
  ]);
  expect(tracker.hasActiveWork()).toBe(false);
});

test("a full message writes only what its chunks missed, and a superseded one is not repeated", () => {
  const writes: Written[] = [];
  const tracker = track(writes);

  tracker.handleUpdate({ type: "text", messageId: "m-1", text: "all " });
  tracker.handleUpdate({ type: "message", role: "assistant", messageId: "m-1", text: "all good" });
  tracker.handleUpdate({ type: "thinking", messageId: "t-1", text: "hmm" });
  tracker.handleUpdate({ type: "text", messageId: "m-2", text: "next" });
  tracker.handleUpdate({ type: "message", role: "assistant", messageId: "m-1", text: "all good" });
  tracker.handleUpdate({ type: "message", role: "thinking", messageId: "t-1", text: "hmm, ok" });
  tracker.handleUpdate({ type: "message", role: "assistant", messageId: "m-2", text: "next one" });

  expect(writes).toEqual([
    { type: "text", text: "all " },
    { type: "text", text: "good" },
    { type: "thinking", text: "hmm" },
    { type: "text", text: "next" },
    { type: "thinking", text: ", ok" },
    { type: "text", text: " one" },
  ]);
});
