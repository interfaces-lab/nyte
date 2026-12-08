import type { Models } from "@nyte-ai/ai";
import { createModels } from "@nyte-ai/ai";
import type { AssistantMessage, Message } from "@nyte-ai/ai/types";
import { AssistantMessageEventStream } from "@nyte-ai/ai/utils/event-stream";

type Content = AssistantMessage["content"];

export interface FakeModel {
  readonly models: Models;
  readonly transcripts: Message[][];
  readonly reasoning: (string | undefined)[];
}

export function assistantMessage(
  content: Content,
  stopReason: AssistantMessage["stopReason"] = "stop",
): AssistantMessage {
  return {
    role: "assistant",
    content,
    api: "fake-api",
    provider: "fake",
    model: "fake-1",
    usage: {
      input: 120,
      output: 30,
      cacheRead: 40,
      cacheWrite: 10,
      totalTokens: 200,
      cost: { input: 0.001, output: 0.0005, cacheRead: 0.0001, cacheWrite: 0.0004, total: 0.002 },
    },
    stopReason,
    timestamp: Date.now(),
  };
}

export function streamMessage(message: AssistantMessage): AssistantMessageEventStream {
  const stream = new AssistantMessageEventStream();

  stream.push({ type: "start", partial: message });

  for (const [contentIndex, part] of message.content.entries()) {
    if (part.type === "text") {
      stream.push({ type: "text_delta", contentIndex, delta: part.text, partial: message });
    }

    if (part.type === "thinking") {
      stream.push({ type: "thinking_delta", contentIndex, delta: part.thinking, partial: message });
    }
  }

  if (message.stopReason === "error" || message.stopReason === "aborted") {
    stream.push({ type: "error", reason: message.stopReason, error: message });
  } else if (message.stopReason !== "pending") {
    stream.push({ type: "done", reason: message.stopReason, message });
  }

  stream.end(message);

  return stream;
}

export function fakeModel(answer: (transcript: readonly Message[]) => AssistantMessage): FakeModel {
  const transcripts: Message[][] = [];
  const reasoning: (string | undefined)[] = [];
  const models = createModels({ builtinProviders: false });

  const respond = (context: { readonly messages: Message[] }): AssistantMessageEventStream => {
    transcripts.push(context.messages);

    return streamMessage(answer(context.messages));
  };

  models.addApi({
    id: "fake-api",
    stream: (_model, context) => respond(context),
    streamSimple(_model, context, options) {
      reasoning.push(options?.reasoning);

      return respond(context);
    },
  });

  models.addProvider({
    id: "fake",
    name: "Fake",
    api: "fake-api",
    address: "https://fake.test/v1",
    signIn: [{ method: "api_key", key: "none" }],
    models: [
      { id: "fake-1", name: "Fake 1", contextWindow: 10_000, maxTokens: 1000, reasoning: true },
    ],
  });

  return { models, transcripts, reasoning };
}
