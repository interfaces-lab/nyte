import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync } from "node:fs";
import { open } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { SERVER_START_MS, startServer } from "@nyte-ai/sdk/server/testing";
import type { TestServer } from "@nyte-ai/sdk/server/testing";
import { runManager, scriptedEngine } from "../src/index.ts";
import { VERSION } from "../src/version.ts";
import type { Engine } from "../src/index.ts";
import type { ChatsRunView, IdChat, IdRun, Params } from "@nyte-ai/sdk/server";
import { ended, followNewChat, sendTo, settle, transcript } from "./chats.ts";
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

async function readChild(parent: IdChat): Promise<IdChat> {
  const { chats } = await rig.server.call("chats.list", { parent });
  const child = chats[0];

  if (child === undefined) throw new Error(`${parent} delegated to no chat.`);

  return child.id;
}

test("a message's lines end as a completed run with their entries", async () => {
  const said = "streaming words arrive one at a time ".repeat(8).trim();
  const { chat, events } = await newChat();
  let live = false;
  let liveBeforeItsEntry = false;
  let run: ChatsRunView | undefined;

  await send(chat, `say ${said}\nthink quietly\nrun echo hi`);

  while (run === undefined) {
    const event = await events.next();

    live ||= event.live?.items.some((item) => item.kind === "text" && item.text !== "") === true;

    if (event.turns?.some((turn) => turn.work.steps === 1) === true) liveBeforeItsEntry ||= live;

    run = ended(event);
  }

  expect(run).toMatchObject({ status: "completed" });
  expect(liveBeforeItsEntry).toBe(true);

  const landed = await transcript(rig.server, chat);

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

  await send(chat, `run ${command}\nsay last`);

  while ((await events.next()).turns?.some((turn) => turn.work.last?.startsWith("$ ")) !== true) {
    continue;
  }

  await send(chat, "say steered");

  const writer = await open(hold, "w");

  await writer.close();

  const rest = await settle(rig.server, chat, events);

  expect(rest.run.status).toBe("completed");

  expect(rest.landed).toEqual([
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

  const { landed, run } = await settle(rig.server, chat, events);

  expect(run.status).toBe("completed");
  expect(landed).toContain(`tool ok: ${folder}\n`);
});

test("a chat on a provider no engine answers fails", async () => {
  const { chat, events } = await newChat({ model: { provider: "nope", id: "nope-1" } });

  await send(chat, "say hi");

  const { run } = await settle(rig.server, chat, events);

  expect(run).toMatchObject({
    status: "failed",
    error: "No engine answers the provider nope. Choose another model.",
  });
});

test("a fail line with a class fails the run with that class, and one without fails it unclassed", async () => {
  const classed = await newChat();
  await send(classed.chat, "fail auth The provider rejected the sign-in.");
  const plain = await newChat();
  await send(plain.chat, "fail Something odd happened.");

  expect((await settle(rig.server, classed.chat, classed.events)).run).toMatchObject({
    status: "failed",
    error: "The provider rejected the sign-in.",
    failure: "auth",
  });
  expect((await settle(rig.server, plain.chat, plain.events)).run).not.toHaveProperty("failure");
});

test("an ask line waits for the owner's answer and says it", async () => {
  const { chat, events } = await newChat();
  const watching = new AbortController();

  await send(chat, "ask Ship it? | yes | no");

  let question: string | undefined;

  for await (const { records } of rig.server.watch(
    "activity.watch",
    {},
    { signal: watching.signal },
  )) {
    question = records.find((record) => record.chat === chat && record.state === "blocked")?.id;

    if (question !== undefined) break;
  }

  watching.abort();

  if (question === undefined) throw new Error("activity.watch ended before the question showed");

  await rig.server.call("activity.act", { id: question, action: "yes" });

  const { landed, run } = await settle(rig.server, chat, events);

  expect(run.status).toBe("completed");
  expect(landed).toContain("assistant: You answered: yes");
});

test("a compaction the owner asks for lands under the ID they gave", async () => {
  const { chat, events } = await newChat();

  await send(chat, "say hello");
  await settle(rig.server, chat, events);

  const id = `entry_${crypto.randomUUID()}` satisfies Params<"chats.compact">["id"];
  const { entry } = await rig.server.call("chats.compact", { chat, id });

  expect(entry).toMatchObject({ id, message: { role: "compaction" } });
});

test("a delegate line hands its lines to another chat and says its report", async () => {
  const { chat, events } = await newChat();

  await send(chat, "delegate say inner work; say inner done");

  const { landed, run } = await settle(rig.server, chat, events);

  expect(run.status).toBe("completed");

  expect(landed).toEqual([
    "user: delegate say inner work; say inner done",
    String.raw`assistant: delegate {"task":"say inner work\nsay inner done"}`,
    "tool ok: inner done",
    "assistant: Ran `delegate`: inner done",
  ]);

  const child = await readChild(chat);

  expect(await transcript(rig.server, child)).toEqual([
    "user: say inner work\nsay inner done",
    "assistant: inner work",
    "assistant: inner done",
  ]);
});

test("a background line goes on at once and reads the report when it comes", async () => {
  const { chat, events } = await newChat();
  const statuses = new Map<string, string | undefined>();
  let reported = false;

  await send(chat, "background say from behind\nsay in front");

  while (!reported || [...statuses.values()].some((status) => status !== "completed")) {
    const event = await events.next();

    reported ||= event.turns?.some((turn) => turn.from !== undefined) === true;
    for (const changed of event.runs ?? []) statuses.set(changed.id, changed.status);
  }

  const landed = await transcript(rig.server, chat);
  const child = await readChild(chat);
  const report = landed.indexOf(`user from ${child}: from behind`);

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

const TWO_SECOND_LONG_RETRIES_MS = 20_000;

test(
  "a retry line shows each attempt on the run, and the next text ends it",
  async () => {
    const { chat, events } = await newChat();
    const attempts: number[] = [];
    const sent = Date.now();

    await send(chat, "retry 2 529 overloaded\nsay recovered");

    for (;;) {
      const event = await events.next();
      const retry = event.runs?.at(-1)?.retry;

      if (retry !== undefined && attempts.at(-1) !== retry.attempt) {
        expect(retry.reason).toBe("529 overloaded");
        expect(Date.parse(retry.until)).toBeGreaterThanOrEqual(sent + 1000);
        attempts.push(retry.attempt);
      }
      if (ended(event) !== undefined) break;
    }

    expect(attempts).toEqual([1, 2]);
    expect((await rig.server.call("chats.read", { chat })).runs?.at(-1)?.retry).toBeUndefined();
    expect((await transcript(rig.server, chat)).at(-1)).toBe("assistant: recovered");
  },
  TWO_SECOND_LONG_RETRIES_MS,
);

test("an await line waits on the agent a background line started, and the run says so", async () => {
  const { chat, events } = await newChat();
  let waitedOn: string | undefined;

  await send(chat, "background sleep 1; say from behind\nawait");

  for (;;) {
    const event = await events.next();
    const waiting = event.runs?.at(-1)?.waiting;

    if (waiting?.on === "subagent") waitedOn ??= waiting.chat;
    if (ended(event) !== undefined) break;
  }

  const child = await readChild(chat);

  expect(waitedOn).toBe(child);
  expect((await transcript(rig.server, chat)).at(-1)).toBe(
    `assistant: Ran \`await ${child}\`: from behind`,
  );
});
