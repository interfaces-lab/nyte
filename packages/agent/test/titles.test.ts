import { afterAll, beforeAll, expect, test } from "vitest";
import { createModels } from "@nyte-ai/ai";
import type { Message } from "@nyte-ai/ai/types";
import { AssistantMessageEventStream } from "@nyte-ai/ai/utils/event-stream";
import type { CallOptions, Method, Params, Result, Server } from "@nyte-ai/sdk/server";
import { SERVER_START_MS, startServer } from "@nyte-ai/sdk/server/testing";
import type { TestServer } from "@nyte-ai/sdk/server/testing";
import { createLink, modelEngine, runManager } from "../src/index.ts";
import type { Link } from "../src/index.ts";
import { TITLE_PROMPT } from "../src/titles.ts";
import { VERSION } from "../src/version.ts";
import type { Events } from "./chats.ts";
import { followNewChat, sendTo, settle } from "./chats.ts";
import { assistantMessage, streamMessage } from "./fake-model.ts";

interface TitleRequest {
  readonly asked: string;
  readonly answer: (title: string) => void;
}

const titleRequests: TitleRequest[] = [];
const titleWaiters: ((request: TitleRequest) => void)[] = [];
const titled: (() => void)[] = [];

function lastText(message: Message | undefined): string {
  if (message === undefined || message.role === "assistant") return "";
  if (typeof message.content === "string") return message.content;

  return message.content.map((part) => (part.type === "text" ? part.text : "")).join("");
}

function nextTitleRequest(): Promise<TitleRequest> {
  const waiting = titleRequests.shift();

  if (waiting !== undefined) return Promise.resolve(waiting);

  return new Promise((resolve) => titleWaiters.push(resolve));
}

function titleAnswered(): Promise<void> {
  return new Promise((resolve) => titled.push(resolve));
}

function askForTitle(asked: string): AssistantMessageEventStream {
  const stream = new AssistantMessageEventStream();

  const answer = (title: string): void => {
    void (async () => {
      const answered = streamMessage(assistantMessage([{ type: "text", text: title }]));

      for await (const event of answered) stream.push(event);
      stream.end();
    })();
  };

  const waiter = titleWaiters.shift();

  if (waiter === undefined) titleRequests.push({ asked, answer });
  else waiter({ asked, answer });

  return stream;
}

const models = createModels({ builtinProviders: false });

models.addApi({
  id: "fake-api",
  stream: () => streamMessage(assistantMessage([])),
  streamSimple(_model, context) {
    const instructions = context.messages[0]?.role === "system" ? context.messages[0].content : "";
    const said = lastText(context.messages.at(-1));

    if (instructions === TITLE_PROMPT) return askForTitle(said);

    return streamMessage(assistantMessage([{ type: "text", text: `Echo: ${said}` }]));
  },
});

models.addProvider({
  id: "fake",
  name: "Fake",
  api: "fake-api",
  address: "https://fake.test/v1",
  signIn: [{ method: "api_key", key: "none" }],
  models: [{ id: "fake-1", name: "Fake 1", contextWindow: 10_000, maxTokens: 1000 }],
});

function signalingTitles(link: Link): Link {
  const wrap = (server: Server): Server => {
    async function call<M extends Method>(
      method: M,
      params: Params<M>,
      options?: CallOptions,
    ): Promise<Result<M>> {
      const answered = await server.call(method, params, options);

      if (method === "chats.title") titled.shift()?.();

      return answered;
    }

    return {
      call,
      watch: (method, params, options) => server.watch(method, params, options),
      closed: server.closed,
      close: () => server.close(),
    };
  };

  return {
    connect: (server) => link.connect(server),
    server: async (signal) => wrap(await link.server(signal)),
  };
}

async function untilTitled(events: Events, title: string): Promise<void> {
  for (;;) if ((await events.next()).chat.title === title) return;
}

const stopping = new AbortController();

let rig: TestServer;

let managed: Promise<void>;

beforeAll(async () => {
  rig = await startServer();
  await rig.server.call("models.set_default", { model: { provider: "fake", id: "fake-1" } });

  const link = createLink();

  managed = runManager({
    socket: rig.engineSocket,
    engines: [modelEngine({ models, link: signalingTitles(link) })],
    version: VERSION,
    signal: stopping.signal,
    link,
    log: () => undefined,
  });
}, SERVER_START_MS);

afterAll(async () => {
  stopping.abort();
  await managed;
  await rig.stop();
});

test("a chat is named by its model from its first message, beside the run, and a later run asks nothing", async () => {
  const { server } = rig;
  const { chat, events } = await followNewChat(server, stopping.signal);

  await sendTo(server, chat, "Why does fetch time out?\nIt hangs on CI.");
  const asked = await nextTitleRequest();

  expect(asked.asked).toContain("<message>\nWhy does fetch time out?\nIt hangs on CI.\n</message>");
  expect((await settle(server, chat, events)).landed).toContain(
    "assistant: Echo: Why does fetch time out?\nIt hangs on CI.",
  );
  expect((await server.call("chats.read", { chat })).chat.title).toBe("Why does fetch time out?");

  const answered = titleAnswered();

  asked.answer("\nTimeout for flaky fetch\nignored");
  await answered;
  await untilTitled(events, "Timeout for flaky fetch");

  await sendTo(server, chat, "Thanks.");
  await settle(server, chat, events);
  expect(titleRequests).toHaveLength(0);
  expect((await server.call("chats.read", { chat })).chat.title).toBe("Timeout for flaky fetch");
});

test("a title the owner gave while the model was naming the chat stays", async () => {
  const { server } = rig;
  const { chat, events } = await followNewChat(server, stopping.signal);

  await sendTo(server, chat, "debug the cache");
  const asked = await nextTitleRequest();

  await server.call("chats.update", { chat, title: "Mine" });
  const answered = titleAnswered();

  asked.answer("Cache debugging");
  await answered;
  await settle(server, chat, events);
  expect((await server.call("chats.read", { chat })).chat.title).toBe("Mine");
});

test("a chat with nothing to name yet is named from the conversation once it has a subject", async () => {
  const { server } = rig;
  const { chat, events } = await followNewChat(server, stopping.signal);

  await sendTo(server, chat, "hey");
  (await nextTitleRequest()).answer("NONE");
  await settle(server, chat, events);

  await sendTo(server, chat, "/plan compare the new cache layer with packages/legacy");
  const asked = await nextTitleRequest();

  expect(asked.asked).toContain("Original request:\nhey");
  expect(asked.asked).toContain("Assistant: Echo: hey");
  expect(asked.asked).toContain("User: compare the new cache layer with packages/legacy");

  asked.answer("New cache layer vs legacy");
  await untilTitled(events, "New cache layer vs legacy");
});
