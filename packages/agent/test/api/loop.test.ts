import { expect, test } from "vitest";
import { RETRY_BUDGET_MS, runLoop } from "../../src/api/loop.ts";
import type { Clock, LoopHost } from "../../src/api/loop.ts";
import { NO_USAGE } from "../../src/api/types.ts";
import type {
  AssistantMessage,
  Failure,
  Message,
  ToolCallPart,
  ToolResultMessage,
  UserMessage,
} from "../../src/api/types.ts";
import { RunFailure } from "../../src/run-failure.ts";

const says = (text: string, changes: Partial<AssistantMessage> = {}): AssistantMessage => ({
  role: "assistant",
  content: text === "" ? [] : [{ type: "text", text }],
  provider: "acme",
  api: "anthropic-messages",
  model: "wide-1",
  usage: NO_USAGE,
  stop: "stop",
  ...changes,
});

const calls = (...ids: string[]): AssistantMessage =>
  says("", {
    content: ids.map((id): ToolCallPart => ({
      type: "tool_call",
      id,
      name: "shell",
      input: { command: id },
    })),
  });

const callsTools = (...names: string[]): AssistantMessage =>
  says("", {
    content: names.map((name, index): ToolCallPart => ({
      type: "tool_call",
      id: String(index),
      name,
      input: {},
    })),
  });

const fails = (failure: Failure): AssistantMessage => says("", { failure });
const user = (text: string): UserMessage => ({ role: "user", content: [{ type: "text", text }] });
const result = (call: ToolCallPart, text: string, failed = false): ToolResultMessage => ({
  role: "tool",
  call: call.id,
  name: call.name,
  content: [{ type: "text", text }],
  failed,
});

function instantClock(): Clock & { readonly slept: number[] } {
  let now = 0;
  const slept: number[] = [];
  return {
    slept,
    now: () => now,
    async sleep(ms, signal) {
      signal.throwIfAborted();
      slept.push(ms);
      now += ms;
    },
  };
}

interface Host extends LoopHost {
  readonly log: string[];
  readonly seen: (readonly Message[])[];
}

function host(responses: readonly AssistantMessage[], changes: Partial<LoopHost> = {}): Host {
  const log: string[] = [];
  const seen: (readonly Message[])[] = [];
  let next = 0;
  return {
    log,
    seen,
    async respond(transcript) {
      seen.push([...transcript]);
      const message = responses[next++];
      if (message === undefined) throw new Error("The test's model ran out of answers.");
      return message;
    },
    retrying: (attempt, delayMs, reason) => log.push(`retry ${attempt} in ${delayMs}: ${reason}`),
    async save(message) {
      log.push(
        `save ${message.content.map((part) => (part.type === "tool_call" ? part.id : part.type)).join(",")}`,
      );
    },
    async callTool(call) {
      log.push(`call ${call.id}`);
      return result(call, `ran ${call.id}`);
    },
    async refuseTool(call, reason) {
      log.push(`refuse ${call.id}`);
      return result(call, reason, true);
    },
    takeSteered: async () => [],
    ...changes,
  };
}

const going = new AbortController().signal;

test("a run stopped after it saved its answer ends without asking the model again", async () => {
  const model = host([]);
  expect(await runLoop([user("go"), says("done")], model, going)).toEqual([]);
  expect(model.seen).toEqual([]);
});

test("a response's calls are started together", async () => {
  const started: string[] = [];
  const both = Promise.withResolvers<void>();
  const model = host([calls("a", "b"), says("done")], {
    async callTool(call) {
      started.push(call.id);
      if (started.length === 2) both.resolve();
      await both.promise;
      return result(call, "ran");
    },
  });
  await runLoop([user("go")], model, going);
  expect(started).toEqual(["a", "b"]);
});

test("a response that calls a sequential tool has all its calls run one by one, in order", async () => {
  const log: string[] = [];
  const model = host([callsTools("read", "edit", "read"), says("done")], {
    async callTool(call) {
      log.push(`start ${call.id}`);
      await new Promise(setImmediate);
      log.push(`end ${call.id}`);
      return result(call, "ran");
    },
  });
  const added = await runLoop([user("go")], model, going, { sequentialTools: new Set(["edit"]) });
  expect(log).toEqual(["start 0", "end 0", "start 1", "end 1", "start 2", "end 2"]);
  expect(added.flatMap((message) => (message.role === "tool" ? [message.call] : []))).toEqual([
    "0",
    "1",
    "2",
  ]);
});

test("a run stopped during a sequential call starts none of the calls after it", async () => {
  const stopping = new AbortController();
  const started: string[] = [];
  const model = host([callsTools("edit", "edit")], {
    async callTool(call) {
      started.push(call.id);
      stopping.abort(new Error("stopped"));
      return result(call, "ran");
    },
  });
  await expect(
    runLoop([user("go")], model, stopping.signal, { sequentialTools: new Set(["edit"]) }),
  ).rejects.toThrow("stopped");
  expect(started).toEqual(["0"]);
});

test("a message steered in after the last response is answered too", async () => {
  let steered: UserMessage[] = [user("and this")];
  const model = host([says("first"), says("second")], {
    async takeSteered() {
      const taken = steered;
      steered = [];
      return taken;
    },
  });
  const added = await runLoop([user("go")], model, going);
  expect(model.seen[1]?.at(-1)).toEqual(user("and this"));
  expect(added.map((m) => m.role)).toEqual(["assistant", "user", "assistant"]);
});

test.each<[string, Failure]>([
  ["a rate limit", { class: "rate_limit", message: "slow down", status: 429 }],
  ["an overloaded provider", { class: "overloaded", message: "busy", status: 529 }],
  ["a dropped connection", { class: "network", message: "reset" }],
  ["a server error", { class: "provider", message: "boom", status: 500 }],
])("a response that failed for %s is asked for again", async (_why, failure) => {
  const clock = instantClock();
  const model = host([fails(failure), fails(failure), says("done")]);
  await runLoop([user("go")], model, going, { clock });
  expect(clock.slept).toEqual([2000, 4000]);
  expect(model.log).toEqual([
    `retry 1 in 2000: ${failure.message}`,
    `retry 2 in 4000: ${failure.message}`,
    "save text",
  ]);
});

test("a response that failed for a bad request is not retried or saved", async () => {
  const failure: Failure = { class: "provider", message: "bad request", status: 400 };
  const clock = instantClock();
  const model = host([fails(failure), says("never")]);
  const err = await runLoop([user("go")], model, going, { clock }).catch((error: unknown) => error);
  expect(err).toBeInstanceOf(RunFailure);
  expect(err).toMatchObject({ failure: failure.class, message: failure.message });
  expect(clock.slept).toEqual([]);
  expect(model.log).toEqual([]);
});

test("the wait a provider asks for is kept, and retries stop once five awake minutes are spent", async () => {
  const clock = instantClock();
  const busy = fails({ class: "overloaded", message: "busy", retryAfterMs: 90_000 });
  const model = host(Array.from({ length: 20 }, () => busy));
  await expect(runLoop([user("go")], model, going, { clock })).rejects.toMatchObject({
    failure: "overloaded",
  });
  expect(clock.slept).toEqual([90_000, 90_000, 90_000]);
  expect(clock.now()).toBeLessThanOrEqual(RETRY_BUDGET_MS);
});

test("stopping during a retry's wait ends the loop at once", async () => {
  const stopping = new AbortController();
  const clock: Clock = {
    now: () => 0,
    async sleep(_ms, signal) {
      stopping.abort(new Error("stopped"));
      signal.throwIfAborted();
    },
  };
  const model = host([fails({ class: "overloaded", message: "busy" }), says("never")]);
  await expect(runLoop([user("go")], model, stopping.signal, { clock })).rejects.toThrow("stopped");
  expect(model.seen).toHaveLength(1);
});

test("a cut-off response or invalid JSON input has its calls refused and the model is told", async () => {
  const cut = { ...calls("a"), stop: "length" as const };
  const broken = says("", {
    content: [{ type: "tool_call", id: "b", name: "shell", input: {}, inputError: "not JSON" }],
  });
  const model = host([cut, broken, says("done")]);
  await runLoop([user("go")], model, going);
  expect(model.log).toEqual(["save a", "refuse a", "save b", "refuse b", "save text"]);
  expect(model.seen[2]?.at(-1)).toMatchObject({ role: "tool", failed: true });
});

test("a first response that says nothing rejects, and a later one ends the loop", async () => {
  await expect(runLoop([user("go")], host([says("")]), going)).rejects.toThrow(
    "answered with nothing",
  );
  const added = await runLoop([user("go")], host([calls("a"), says("")]), going);
  expect(added.map((m) => m.role)).toEqual(["assistant", "tool"]);
});

test("a transcript that overflows is compacted once and asked again, then rejects saying so", async () => {
  const overflow = fails({ class: "context_window", message: "prompt is too long" });
  let compactions = 0;
  const compact: LoopHost["compact"] = async () => {
    compactions += 1;
    return [user("a summary")];
  };
  const fits = host([overflow, says("done")], { compact });
  await runLoop([user("one"), user("two")], fits, going);
  expect(compactions).toBe(1);
  expect(fits.seen[1]).toEqual([user("a summary")]);
  await expect(
    runLoop([user("go")], host([overflow, overflow], { compact }), going),
  ).rejects.toMatchObject({
    failure: "context_window",
    message: expect.stringContaining("even shortened"),
  });
  await expect(runLoop([user("go")], host([overflow]), going)).rejects.toMatchObject({
    failure: "context_window",
  });
});

test("a transcript that nearly fills the window is compacted before the next response", async () => {
  let compactions = 0;
  const full = { ...calls("a"), usage: { ...NO_USAGE, input: 900 } };
  const model = host([full, says("done")], {
    async compact() {
      compactions += 1;
      return [user("a summary")];
    },
  });
  await runLoop([user("go")], model, going, { contextWindow: 1000 });
  expect(compactions).toBe(1);
  expect(model.seen[1]).toEqual([user("a summary")]);
});
