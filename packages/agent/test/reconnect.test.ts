import { randomUUIDv7 } from "node:crypto";
import { afterAll, beforeAll, expect, test } from "vitest";
import { SERVER_START_MS, startServer } from "@nyte-ai/sdk/server/testing";
import type { TestServer } from "@nyte-ai/sdk/server/testing";
import { runManager, scriptedEngine } from "../src/index.ts";
import { VERSION } from "../src/version.ts";
import type { Engine } from "../src/index.ts";
import type { ChatsRunView, IdChat, IdEntry } from "@nyte-ai/sdk/server";

const scripted = scriptedEngine();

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

async function sendToNewChat(text: string): Promise<IdChat> {
  const chat: IdChat = `chat_${randomUUIDv7()}`;
  const id: IdEntry = `entry_${randomUUIDv7()}`;

  await rig.server.call("chats.create", { id: chat });
  await rig.server.call("chats.send", { chat, id, text });

  return chat;
}

async function readRun(chat: IdChat): Promise<ChatsRunView | undefined> {
  return (await rig.server.call("chats.read", { chat })).runs?.[0];
}

test("a server that goes away aborts the engine, and the manager claims the run again from the next one", async () => {
  const sleeping = await sendToNewChat("sleep 60");

  await expect.poll(() => readRun(sleeping)).toMatchObject({ status: "running" });
  const interrupted = await readRun(sleeping);

  await rig.restart();

  await expect.poll(() => runsAbortedUnderTheEngine).toContain(interrupted?.id);
  await expect
    .poll(() => readRun(sleeping), { timeout: 10_000 })
    .toMatchObject({ id: interrupted?.id, status: "running" });

  const answered = await sendToNewChat("say back");

  await expect
    .poll(() => readRun(answered), { timeout: 10_000 })
    .toMatchObject({
      status: "completed",
    });
});

test("a manager of another version than the server's is refused, and stops", async () => {
  const refused = runManager({
    socket: rig.engineSocket,
    engines: [scripted],
    version: "0.0.1-other",
    signal: stopping.signal,
    log: () => undefined,
  });

  await expect(refused).rejects.toMatchObject({ code: "denied" });
});
