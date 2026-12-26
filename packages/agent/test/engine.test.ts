import { randomUUIDv7 } from "node:crypto";
import { afterAll, beforeAll, expect, test } from "vitest";
import { SERVER_START_MS, startServer } from "@nyte-ai/sdk/server/testing";
import type { TestServer } from "@nyte-ai/sdk/server/testing";
import type { ChatsRunView, IdChat, IdEntry, Params } from "@nyte-ai/sdk/server";
import { runManager } from "../src/manager.ts";
import type { Engine } from "../src/manager.ts";
import { scriptedEngine } from "../src/scripted.ts";
import { VERSION } from "../src/version.ts";
import { ended, followNewChat, sendTo, settle, transcript } from "./chats.ts";
import type { Events } from "./chats.ts";

const scripted = scriptedEngine({ wordDelayMs: 5, retryDelayMs: 300 });
const runsAbortedUnderTheEngine: string[] = [];

const observed: Engine = {
  name: scripted.name,
  answers: (model) => scripted.answers(model),
  async run(turn, signal) {
    try {
      await scripted.run(turn, signal);
    } finally {
      if (signal.aborted) runsAbortedUnderTheEngine.push(turn.run);
    }
  },
};

const stopping = new AbortController();
let rig: TestServer;
let managed: Promise<void>;

beforeAll(async () => {
  rig = await startServer();
  await rig.server.call("models.set_default", { model: { provider: "scripted", id: "scripted" } });
  managed = runManager({
    socket: rig.engineSocket,
    engines: [observed],
    version: VERSION,
    signal: stopping.signal,
    log: () => undefined,
  });
}, SERVER_START_MS);

afterAll(async () => {
  stopping.abort();
  await managed;
  await rig.stop();
});

const newChat = (
  options: Omit<Params<"chats.create">, "id"> = {},
): Promise<{ readonly chat: IdChat; readonly events: Events }> =>
  followNewChat(rig.server, stopping.signal, options);

test("run failures report missing engines, classed failures, and unclassed failures", async () => {
  const missing = await newChat({ model: { provider: "nope", id: "nope-1" } });
  const classed = await newChat();
  const plain = await newChat();

  await sendTo(rig.server, missing.chat, "say hi");
  await sendTo(rig.server, classed.chat, "fail auth The provider rejected the sign-in.");
  await sendTo(rig.server, plain.chat, "fail Something odd happened.");

  expect((await settle(rig.server, missing.chat, missing.events)).run).toMatchObject({
    status: "failed",
    error: "No engine answers the provider nope. Choose another model.",
  });
  expect((await settle(rig.server, classed.chat, classed.events)).run).toMatchObject({
    status: "failed",
    error: "The provider rejected the sign-in.",
    failure: "auth",
  });
  expect((await settle(rig.server, plain.chat, plain.events)).run).not.toHaveProperty("failure");
});

test("a retry line shows each attempt on the run, and the next text ends it", async () => {
  const { chat, events } = await newChat();
  const attempts: number[] = [];
  const sent = Date.now();

  await sendTo(rig.server, chat, "retry 2 529 overloaded\nsay recovered");
  for (;;) {
    const event = await events.next();
    const retry = event.runs?.at(-1)?.retry;

    if (retry !== undefined && attempts.at(-1) !== retry.attempt) {
      expect(retry.reason).toBe("529 overloaded");
      expect(Date.parse(retry.until)).toBeGreaterThanOrEqual(sent + 300);
      attempts.push(retry.attempt);
    }
    if (ended(event) !== undefined) break;
  }

  expect(attempts).toEqual([1, 2]);
  expect((await rig.server.call("chats.read", { chat })).runs?.at(-1)?.retry).toBeUndefined();
  expect((await transcript(rig.server, chat)).at(-1)).toBe("assistant: recovered");
}, 20_000);

test("a manager of another version is refused, and a server restart aborts and reclaims the run", async () => {
  await expect(
    runManager({
      socket: rig.engineSocket,
      engines: [scripted],
      version: "0.0.1-other",
      signal: stopping.signal,
      log: () => undefined,
    }),
  ).rejects.toMatchObject({ code: "denied" });

  const sendRaw = async (text: string): Promise<IdChat> => {
    const chat: IdChat = `chat_${randomUUIDv7()}`;
    const id: IdEntry = `entry_${randomUUIDv7()}`;

    await rig.server.call("chats.create", { id: chat });
    await rig.server.call("chats.send", { chat, id, text });

    return chat;
  };
  const readRun = async (chat: IdChat): Promise<ChatsRunView | undefined> =>
    (await rig.server.call("chats.read", { chat })).runs?.[0];

  const sleeping = await sendRaw("sleep 60");

  await expect.poll(() => readRun(sleeping)).toMatchObject({ status: "running" });
  const interrupted = await readRun(sleeping);

  await rig.restart();

  await expect.poll(() => runsAbortedUnderTheEngine).toContain(interrupted?.id);
  await expect
    .poll(() => readRun(sleeping), { timeout: 10_000 })
    .toMatchObject({ id: interrupted?.id, status: "running" });

  const answered = await sendRaw("say back");

  await expect
    .poll(() => readRun(answered), { timeout: 10_000 })
    .toMatchObject({ status: "completed" });
});
