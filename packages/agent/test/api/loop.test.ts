import { expect, test } from "vitest";
import { RETRY_BUDGET_MS, runLoop } from "../../src/api/loop.ts";
import type { AwakeClock, LoopHost } from "../../src/api/loop.ts";
import type {
  AssistantMessage,
  Failure,
  Message,
  ToolCallPart,
  ToolResultMessage,
  UserMessage,
} from "../../src/api/types.ts";
import { NO_USAGE } from "../../src/api/types.ts";
import { RunFailure } from "../../src/run-failure.ts";

function says(text: string, changes: Partial<AssistantMessage> = {}): AssistantMessage {
  return {
    role: "assistant",
    content: text === "" ? [] : [{ type: "text", text }],
    provider: "acme",
    api: "anthropic-messages",
    model: "wide-1",
    usage: NO_USAGE,
    stop: "stop",
    ...changes,
  };
}

function calls(...ids: string[]): AssistantMessage {
  return says("", {
    stop: "tool_use",
    content: ids.map((id): ToolCallPart => ({
      type: "tool_call",
      id,
      name: "shell",
      input: { command: id },
    })),
  });
}

function fails(failure: Failure): AssistantMessage {
  return says("", { stop: "error", failure });
}

function user(text: string): UserMessage {
  return { role: "user", content: [{ type: "text", text }] };
}

function result(call: ToolCallPart, text: string, failed = false): ToolResultMessage {
  return {
    role: "tool",
    call: call.id,
    name: call.name,
    content: [{ type: "text", text }],
    failed,
  };
}

function instantClock(): AwakeClock & { readonly slept: number[] } {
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
    async *respond(transcript) {
      seen.push([...transcript]);
      const message = responses[next++];

      if (message === undefined) {
        throw new Error("The test's model was asked more than it had answers.");
      }
      yield { type: "done", message };
    },
    show: () => undefined,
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

test("a response's tools run after it is saved, and the model is asked again with their results", async () => {
  const model = host([calls("a"), says("done")]);
  const added = await runLoop([user("go")], model, going);

  expect(model.log).toEqual(["save a", "call a", "save text"]);
  expect(model.seen[1]?.map((message) => message.role)).toEqual(["user", "assistant", "tool"]);
  expect(added.map((message) => message.role)).toEqual(["assistant", "tool", "assistant"]);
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
  expect(added.map((message) => message.role)).toEqual(["assistant", "user", "assistant"]);
});

test("a response that fails for good rejects with its failure's class, and nothing of it is saved", async () => {
  const model = host([fails({ class: "quota", message: "You are out of credit.", status: 402 })]);
  const failed = await runLoop([user("go")], model, going).catch((error: unknown) => error);

  expect(failed).toBeInstanceOf(RunFailure);
  expect(failed).toMatchObject({ failure: "quota", message: "You are out of credit." });
  expect(model.log).toEqual([]);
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

test.each<[string, Failure]>([
  [
    "a request the provider calls wrong",
    { class: "provider", message: "bad request", status: 400 },
  ],
  ["a refused sign-in with nothing new to try", { class: "auth", message: "no", status: 401 }],
])("a response that failed for %s is not asked for again", async (_why, failure) => {
  const clock = instantClock();
  const model = host([fails(failure), says("never")]);

  await expect(runLoop([user("go")], model, going, { clock })).rejects.toMatchObject({
    failure: failure.class,
  });
  expect(clock.slept).toEqual([]);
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

test("a refused sign-in is tried once more when the host signed in again", async () => {
  const refused = fails({ class: "auth", message: "token revoked", status: 401 });
  let asked = 0;
  const model = host([refused, refused, says("never")], {
    async reauthorize() {
      asked += 1;

      return true;
    },
  });

  await expect(
    runLoop([user("go")], model, going, { clock: instantClock() }),
  ).rejects.toMatchObject({ failure: "auth" });
  expect(asked).toBe(1);
  expect(model.seen).toHaveLength(2);
});

test("stopping during a retry's wait ends the loop at once", async () => {
  const stopping = new AbortController();
  const clock: AwakeClock = {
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

test("a response cut off at its output limit, or with input that isn't JSON, has its calls refused and the model is told", async () => {
  const cut = { ...calls("a"), stop: "length" as const };
  const broken = says("", {
    stop: "tool_use",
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

  const model = host([calls("a"), says("")]);

  expect((await runLoop([user("go")], model, going)).map((message) => message.role)).toEqual([
    "assistant",
    "tool",
  ]);
});

test("a transcript the model can't fit is compacted once and asked again, then rejects saying so", async () => {
  const overflow = fails({
    class: "context_window",
    message: "prompt is too long",
    overflow: true,
  });
  const compacted: number[] = [];
  const compact: LoopHost["compact"] = async (transcript) => {
    compacted.push(transcript.length);

    return [user("a summary")];
  };
  const fits = host([overflow, says("done")], { compact });

  await runLoop([user("one"), user("two")], fits, going);
  expect(compacted).toEqual([2]);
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
  const compacted: number[] = [];
  const full = { ...calls("a"), usage: { ...NO_USAGE, input: 900 } };
  const model = host([full, says("done")], {
    async compact(transcript) {
      compacted.push(transcript.length);

      return [user("a summary")];
    },
  });

  await runLoop([user("go")], model, going, { contextWindow: 1000 });
  expect(compacted).toEqual([3]);
  expect(model.seen[1]).toEqual([user("a summary")]);
});
