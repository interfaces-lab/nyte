import { expect, test } from "vitest";
import type { AssistantMessage, Message, ToolCall, UserMessage } from "@nyte-ai/ai/types";
import { runLoop } from "../src/loop.ts";
import type { LoopDelta, LoopHost } from "../src/loop.ts";
import { assistantMessage, streamMessage } from "./fake-model.ts";

const hello: UserMessage = { role: "user", content: "hello", timestamp: 0 };

const listFiles: ToolCall = { type: "toolCall", id: "call_1", name: "shell", arguments: {} };

interface Told {
  readonly host: LoopHost;
  readonly steps: string[];
}

function hostAnswering(
  responses: readonly AssistantMessage[],
  steered: readonly UserMessage[][] = [],
): Told {
  const steps: string[] = [];
  let response = 0;
  let take = 0;

  return {
    steps,
    host: {
      respond(transcript: readonly Message[]) {
        steps.push(`respond to ${transcript.length}`);
        response += 1;

        return streamMessage(responses[response - 1] ?? assistantMessage([], "error"));
      },
      show(delta: LoopDelta) {
        steps.push(`show ${delta.kind} ${delta.contentIndex}: ${delta.text}`);
      },
      async save(message) {
        steps.push(`save ${message.content.length}`);
      },
      async callTool(call) {
        steps.push(`call ${call.id}`);

        return {
          role: "toolResult",
          toolCallId: call.id,
          toolName: call.name,
          content: [{ type: "text", text: "a.txt" }],
          isError: false,
          timestamp: 0,
        };
      },
      async refuseTool(call, reason) {
        steps.push(`refuse ${call.id}: ${reason}`);

        return {
          role: "toolResult",
          toolCallId: call.id,
          toolName: call.name,
          content: [{ type: "text", text: reason }],
          isError: true,
          timestamp: 0,
        };
      },
      async takeSteered() {
        take += 1;

        return steered[take - 1] ?? [];
      },
    },
  };
}

test("a response's tools run after it is saved, and the model is asked again with their results", async () => {
  const { host, steps } = hostAnswering([
    assistantMessage([{ type: "text", text: "Looking." }, listFiles], "toolUse"),
    assistantMessage([{ type: "text", text: "One file." }]),
  ]);

  const added = await runLoop([hello], host, new AbortController().signal);

  expect(steps).toEqual([
    "respond to 1",
    "show text 0: Looking.",
    "save 2",
    "call call_1",
    "respond to 3",
    "show text 0: One file.",
    "save 1",
  ]);

  expect(added.map((message) => message.role)).toEqual(["assistant", "toolResult", "assistant"]);
});

test("a message steered in after the last response is answered too", async () => {
  const steer: UserMessage = { role: "user", content: "and b?", timestamp: 0 };

  const { host, steps } = hostAnswering(
    [
      assistantMessage([{ type: "text", text: "One file." }]),
      assistantMessage([{ type: "text", text: "No b." }]),
    ],
    [[steer]],
  );

  const added = await runLoop([hello], host, new AbortController().signal);

  expect(steps.filter((step) => step.startsWith("respond"))).toEqual([
    "respond to 1",
    "respond to 3",
  ]);

  expect(added.map((message) => message.role)).toEqual(["assistant", "user", "assistant"]);
});

test("a response that fails rejects with its error, and nothing of it is saved", async () => {
  const failed = { ...assistantMessage([], "error"), errorMessage: "The key is not valid." };
  const { host, steps } = hostAnswering([failed]);

  await expect(runLoop([hello], host, new AbortController().signal)).rejects.toThrow(
    "The key is not valid.",
  );

  expect(steps).toEqual(["respond to 1"]);
});

test("an aborted signal rejects with its reason", async () => {
  const stopping = new AbortController();
  const { host } = hostAnswering([assistantMessage([], "aborted")]);

  stopping.abort(new Error("stopped"));

  await expect(runLoop([hello], host, stopping.signal)).rejects.toThrow("stopped");
});

test("a response that failed for a passing reason is asked for again", async () => {
  const overloaded = { ...assistantMessage([], "error"), errorMessage: "529 overloaded" };
  const { host, steps } = hostAnswering([
    overloaded,
    overloaded,
    assistantMessage([{ type: "text", text: "Here now." }]),
  ]);

  const added = await runLoop([hello], host, new AbortController().signal, {
    retry: { enabled: true, maxRetries: 3, baseDelayMs: 1 },
  });

  expect(steps.filter((step) => step.startsWith("respond"))).toHaveLength(3);
  expect(added).toHaveLength(1);
});

test("a response that keeps failing rejects once the retries are spent", async () => {
  const overloaded = { ...assistantMessage([], "error"), errorMessage: "529 overloaded" };
  const { host, steps } = hostAnswering([overloaded, overloaded, overloaded]);

  await expect(
    runLoop([hello], host, new AbortController().signal, {
      retry: { enabled: true, maxRetries: 2, baseDelayMs: 1 },
    }),
  ).rejects.toThrow("529 overloaded");

  expect(steps).toEqual(["respond to 1", "respond to 1", "respond to 1"]);
});

test("a response cut off at its output limit has its calls refused, and the model is told", async () => {
  const { host, steps } = hostAnswering([
    assistantMessage([listFiles], "length"),
    assistantMessage([{ type: "text", text: "Shorter, then." }]),
  ]);

  await runLoop([hello], host, new AbortController().signal);

  expect(steps.filter((step) => step.startsWith("call"))).toEqual([]);
  expect(steps.find((step) => step.startsWith("refuse"))).toMatch(
    /^refuse call_1: This call was not run/u,
  );
  expect(steps.at(-1)).toBe("save 1");
});

test("a response's calls are started together", async () => {
  const second: ToolCall = { ...listFiles, id: "call_2" };
  const started: string[] = [];
  const release = Promise.withResolvers<void>();

  const { host } = hostAnswering([
    assistantMessage([listFiles, second], "toolUse"),
    assistantMessage([{ type: "text", text: "Both read." }]),
  ]);

  const together: LoopHost = {
    ...host,
    async callTool(call, signal) {
      started.push(call.id);
      if (started.length === 2) release.resolve();
      await release.promise;

      return host.callTool(call, signal);
    },
  };

  const added = await runLoop([hello], together, new AbortController().signal);

  expect(started).toEqual(["call_1", "call_2"]);
  expect(added.map((message) => message.role)).toEqual([
    "assistant",
    "toolResult",
    "toolResult",
    "assistant",
  ]);
});

test("a first response that says nothing rejects", async () => {
  const { host } = hostAnswering([assistantMessage([{ type: "text", text: " " }])]);

  await expect(runLoop([hello], host, new AbortController().signal)).rejects.toThrow(
    "The model answered with nothing.",
  );
});

test("a transcript the model can't fit rejects saying so", async () => {
  const tooLong = {
    ...assistantMessage([], "error"),
    errorMessage: "prompt is too long: 250000 tokens > 200000 maximum",
  };
  const { host } = hostAnswering([tooLong]);

  await expect(runLoop([hello], host, new AbortController().signal)).rejects.toThrow(
    /doesn't fit in the model's context window/u,
  );
});

test("a transcript the model can't fit is compacted once, and the model is asked again", async () => {
  const tooLong = {
    ...assistantMessage([], "error"),
    errorMessage: "prompt is too long: 250000 tokens > 200000 maximum",
  };
  const { host, steps } = hostAnswering([
    tooLong,
    assistantMessage([{ type: "text", text: "Now it fits." }]),
  ]);
  const summary: UserMessage = { role: "user", content: "summary", timestamp: 0 };

  const compacting: LoopHost = {
    ...host,
    async compact(transcript) {
      steps.push(`compact ${transcript.length}`);

      return [summary];
    },
  };

  await runLoop([hello, hello, hello], compacting, new AbortController().signal);

  expect(steps).toEqual([
    "respond to 3",
    "compact 3",
    "respond to 1",
    "show text 0: Now it fits.",
    "save 1",
  ]);

  const { host: stillTooLong } = hostAnswering([tooLong, tooLong]);

  await expect(
    runLoop(
      [hello],
      { ...stillTooLong, compact: async () => [summary] },
      new AbortController().signal,
    ),
  ).rejects.toThrow(/doesn't fit in the model's context window, even shortened/u);
});

test("a transcript that nearly fills the window is compacted before the next response", async () => {
  const nearlyFull = assistantMessage([listFiles], "toolUse");

  nearlyFull.usage.input = 900;

  const { host, steps } = hostAnswering([
    nearlyFull,
    assistantMessage([{ type: "text", text: "Done." }]),
  ]);

  const compacting: LoopHost = {
    ...host,
    async compact(transcript) {
      steps.push(`compact ${transcript.length}`);

      return [{ role: "user", content: "summary", timestamp: 0 }];
    },
  };

  await runLoop([hello], compacting, new AbortController().signal, { contextWindow: 1000 });

  expect(steps).toEqual([
    "respond to 1",
    "save 1",
    "call call_1",
    "compact 3",
    "respond to 1",
    "show text 0: Done.",
    "save 1",
  ]);
});
