import { randomUUIDv7 } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import type { UserMessage } from "@nyte-ai/ai/types";
import { SERVER_START_MS, startServer } from "@nyte-ai/sdk/server/testing";
import type { TestServer } from "@nyte-ai/sdk/server/testing";
import type { ChatsAttachment, IdChat, IdEntry } from "@nyte-ai/sdk/server";
import { modelEngine, runManager } from "../src/index.ts";
import { VERSION } from "../src/version.ts";
import { followNewChat, settle } from "./chats.ts";
import { assistantMessage, fakeModel } from "./fake-model.ts";

const PNG = Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010806000000", "hex");

const fake = fakeModel(() => assistantMessage([{ type: "text", text: "Seen." }]));

const stopping = new AbortController();

let rig: TestServer;

let managed: Promise<void>;

beforeAll(async () => {
  rig = await startServer();
  await rig.server.call("models.set_default", { model: { provider: "fake", id: "fake-1" } });

  managed = runManager({
    socket: rig.engineSocket,
    engines: [modelEngine({ models: fake.models })],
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

async function send(chat: IdChat, text: string, files: ChatsAttachment[] = []): Promise<void> {
  const id: IdEntry = `entry_${randomUUIDv7()}`;

  await rig.server.call("chats.send", { chat, id, text, files });
}

function latestAsked(): UserMessage | undefined {
  return fake.transcripts.at(-1)?.findLast((message) => message.role === "user");
}

test("an image sent with a message reaches the model as the image, and another file as a line naming it", async () => {
  const folder = mkdtempSync(join(tmpdir(), "nyte-attach-"));
  const notes = join(folder, "notes.txt");

  writeFileSync(join(folder, "shot.png"), PNG);
  writeFileSync(notes, "remember the milk\n");

  const { chat, events } = await followNewChat(rig.server, stopping.signal, { folder });

  await send(chat, "look", [{ path: "shot.png" }, { path: notes }]);
  expect((await settle(rig.server, chat, events)).run).toMatchObject({ status: "completed" });

  expect(latestAsked()?.content).toEqual([
    { type: "text", text: "look" },
    { type: "image", data: PNG.toString("base64"), mimeType: "image/png" },
    { type: "text", text: `Attached file: ${notes} (text/plain, 18 bytes)` },
  ]);
});

test("an image that can no longer be read reaches the model as a line saying so, and the run goes on", async () => {
  const folder = mkdtempSync(join(tmpdir(), "nyte-attach-"));
  const shot = join(folder, "shot.png");

  writeFileSync(shot, PNG);

  const { chat, events } = await followNewChat(rig.server, stopping.signal, { folder });

  await send(chat, "", [{ path: shot }]);
  expect((await settle(rig.server, chat, events)).run).toMatchObject({ status: "completed" });

  rmSync(shot);

  await send(chat, "and now?");
  expect((await settle(rig.server, chat, events)).run).toMatchObject({ status: "completed" });

  const replayed = fake.transcripts.at(-1) ?? [];
  const sentImage = replayed.find((message) => message.role === "user");

  expect(sentImage?.content).toEqual([
    {
      type: "text",
      text: expect.stringMatching(
        new RegExp(
          `^Attached file ${shot} \\(image/png, ${PNG.length} bytes\\) can no longer be read: `,
          "u",
        ),
      ),
    },
  ]);
});
