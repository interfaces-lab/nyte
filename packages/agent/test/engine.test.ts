import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync } from "node:fs";
import { open } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { SERVER_START_MS, startServer } from "@nyte-ai/sdk/server/testing";
import type { TestServer } from "@nyte-ai/sdk/server/testing";
import { runManager, scriptedEngine, joinText } from "../src/index.ts";
import { VERSION } from "../src/version.ts";
import type { Engine } from "../src/index.ts";
import type { ChatsChange, IdChat, IdQuestion, IdRun, Params, StoreRun } from "@nyte-ai/sdk/server";
import { describe, ended, followNewChat, sendTo, settle } from "./chats.ts";
import type { Events } from "./chats.ts";

const scripted = scriptedEngine({ wordDelayMs: 5 });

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

function newChat(
  options: Omit<Params<"chats.create">, "id"> = {},
): Promise<{ readonly chat: IdChat; readonly events: Events }> {
  return followNewChat(rig.server, stopping.signal, options);
}

function send(chat: IdChat, text: string): Promise<void> {
  return sendTo(rig.server, chat, text);
}

async function readChild(parent: IdChat): Promise<ChatsChange> {
  const { chats } = await rig.server.call("chats.list", {});
  const child = chats.find((listed) => listed.chat.parent?.chat === parent);

  if (child === undefined) throw new Error(`${parent} delegated to no chat.`);

  return rig.server.call("chats.read", { chat: child.chat.id });
}

test("a message's lines end as a completed run with their entries", async () => {
  const said = "streaming words arrive one at a time ".repeat(8).trim();
  const { chat, events } = await newChat();
  const landed: string[] = [];
  let live = false;
  let liveBeforeItsEntry = false;
  let run: StoreRun | undefined;

  await send(chat, `say ${said}\nthink quietly\nrun echo hi`);

  while (run === undefined) {
    const event = await events.next();

    live ||= event.live?.items.some((item) => item.kind === "text" && item.text !== "") === true;

    for (const landing of event.entries ?? []) {
      if (landing.message.role === "assistant" && joinText(landing.message) === said) {
        liveBeforeItsEntry = live;
      }
      landed.push(describe(landing.message));
    }

    run = ended(event);
  }

  expect(run).toMatchObject({ status: "completed" });
  expect(liveBeforeItsEntry).toBe(true);

  expect(landed).toEqual([
    `user: say ${said}\nthink quietly\nrun echo hi`,
    `assistant: ${said}`,
    'assistant: (thinking quietly) shell {"command":"echo hi"}',
    "tool ok: hi\n",
    "assistant: Ran `echo hi`: hi",
  ]);
});

test("a message steered during a step is acted on before the lines left", async () => {
  const hold = join(mkdtempSync(join(tmpdir(), "nyte-agent-")), "hold");

  execFileSync("mkfifo", [hold]);

  const command = `cat '${hold}'`;
  const { chat, events } = await newChat();
  const landed: string[] = [];

  await send(chat, `run ${command}\nsay last`);

  while (!landed.some((line) => line.startsWith("assistant: shell"))) {
    const event = await events.next();

    landed.push(...(event.entries ?? []).map((landing) => describe(landing.message)));
  }

  await send(chat, "say steered");

  const writer = await open(hold, "w");

  await writer.close();

  const rest = await settle(events);

  expect(rest.run.status).toBe("completed");

  expect([...landed, ...rest.landed]).toEqual([
    `user: run ${command}\nsay last`,
    `assistant: shell ${JSON.stringify({ command })}`,
    "tool ok: ",
    `assistant: Ran \`${command}\`: no output.`,
    "user: say steered",
    "assistant: steered",
    "assistant: last",
  ]);
});

test("a chat's tools run in its folder", async () => {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), "nyte-agent-")));
  const { chat, events } = await newChat({ folder });

  await send(chat, "run pwd");

  const { landed, run } = await settle(events);

  expect(run.status).toBe("completed");
  expect(landed).toContain(`tool ok: ${folder}\n`);
});

test("a chat on a provider no engine answers fails", async () => {
  const { chat, events } = await newChat({ model: { provider: "nope", id: "nope-1" } });

  await send(chat, "say hi");

  const { run } = await settle(events);

  expect(run).toMatchObject({
    status: "failed",
    error: "No engine answers the provider nope. Choose another model.",
  });
});

test("an ask line waits for the owner's answer and says it", async () => {
  const { chat, events } = await newChat();
  let question: IdQuestion | undefined;

  await send(chat, "ask Ship it? | yes | no");

  while (question === undefined) question = (await events.next()).questions?.[0]?.id;

  await rig.server.call("questions.answer", { chat, question, option: "yes" });

  const { landed, run } = await settle(events);

  expect(run.status).toBe("completed");
  expect(landed).toContain("assistant: You answered: yes");
});

test("a delegate line hands its lines to another chat and says its report", async () => {
  const { chat, events } = await newChat();

  await send(chat, "delegate say inner work; say inner done");

  const { landed, run } = await settle(events);

  expect(run.status).toBe("completed");

  expect(landed).toEqual([
    "user: delegate say inner work; say inner done",
    String.raw`assistant: delegate {"task":"say inner work\nsay inner done"}`,
    "tool ok: inner done",
    "assistant: Ran `delegate`: inner done",
  ]);

  const child = await readChild(chat);

  expect(child.entries?.map((landing) => describe(landing.message))).toEqual([
    "user: say inner work\nsay inner done",
    "assistant: inner work",
    "assistant: inner done",
  ]);
});

test("a background line goes on at once and reads the report when it comes", async () => {
  const { chat, events } = await newChat();
  const landed: string[] = [];
  const statuses = new Map<string, string>();

  await send(chat, "background say from behind\nsay in front");

  while (
    !landed.includes("assistant: Report received: from behind") ||
    [...statuses.values()].some((status) => status !== "completed")
  ) {
    const event = await events.next();

    landed.push(...(event.entries ?? []).map((landing) => describe(landing.message)));
    for (const changed of event.runs ?? []) statuses.set(changed.id, changed.status);
  }

  const child = await readChild(chat);
  const report = landed.indexOf(`user from ${child.chat?.id}: from behind`);

  expect(landed).toContain("assistant: in front");
  expect(report).toBeGreaterThanOrEqual(0);
  expect(landed[report + 1]).toBe("assistant: Report received: from behind");
});

test("a stop during sleep ends the run stopped and aborts the engine", async () => {
  const { chat, events } = await newChat();
  let running: IdRun | undefined;

  await send(chat, "sleep 60");

  while (running === undefined) {
    const latest = (await events.next()).runs?.[0];

    if (latest?.status === "running") running = latest.id;
  }

  await rig.server.call("runs.stop", { chat, run: running });

  const read = await rig.server.call("chats.read", { chat });

  expect(read.runs?.[0]?.status).toBe("stopped");
  await expect.poll(() => runsAbortedUnderTheEngine).toContain(running);
});
