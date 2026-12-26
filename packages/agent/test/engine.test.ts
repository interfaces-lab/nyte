import { execFileSync } from "node:child_process";
import { randomUUIDv7 } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { open } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { SERVER_START_MS, startServer } from "@nyte-ai/sdk/server/testing";
import type { TestServer } from "@nyte-ai/sdk/server/testing";
import type { ChatsRunView, IdChat, IdEntry, IdRun, Params } from "@nyte-ai/sdk/server";
import { runManager } from "../src/manager.ts";
import type { Engine } from "../src/manager.ts";
import { scriptedEngine } from "../src/scripted.ts";
import { VERSION } from "../src/version.ts";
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

const newChat = (
  options: Omit<Params<"chats.create">, "id"> = {},
): Promise<{ readonly chat: IdChat; readonly events: Events }> =>
  followNewChat(rig.server, stopping.signal, options);

async function readChild(parent: IdChat): Promise<IdChat> {
  const { chats } = await rig.server.call("chats.list", { parent });
  const child = chats[0];

  if (child === undefined) throw new Error(`${parent} delegated to no chat.`);

  return child.id;
}

test("a message's lines stream live and end as a completed run with their entries", async () => {
  const said = "streaming words arrive one at a time ".repeat(8).trim();
  const { chat, events } = await newChat();
  let live = false;
  let liveBeforeItsEntry = false;
  let run: ChatsRunView | undefined;

  await sendTo(rig.server, chat, `say ${said}\nthink quietly\nrun echo hi`);

  while (run === undefined) {
    const event = await events.next();

    live ||= event.live?.items.some((item) => item.kind === "text" && item.text !== "") === true;
    if (event.turns?.some((turn) => turn.work.steps === 1)) liveBeforeItsEntry ||= live;
    run = ended(event);
  }

  expect(run).toMatchObject({ status: "completed" });
  expect(liveBeforeItsEntry).toBe(true);
  expect(await transcript(rig.server, chat)).toEqual([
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

  await sendTo(rig.server, chat, `run ${command}\nsay last`);
  while (!(await events.next()).turns?.some((turn) => turn.work.last?.startsWith("$ "))) continue;

  await sendTo(rig.server, chat, "say steered");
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

test("an ask line waits for the owner's answer and says it", async () => {
  const { chat, events } = await newChat();
  const watching = new AbortController();

  await sendTo(rig.server, chat, "ask Ship it? | yes | no");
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

  await rig.server.call("activity.act", { id: question, answers: [["yes, on Monday"]] });
  const { landed, run } = await settle(rig.server, chat, events);

  expect(run.status).toBe("completed");
  expect(landed).toContain("assistant: You answered: yes, on Monday");
});

test("a compaction the owner asks for lands under the ID they gave", async () => {
  const { chat, events } = await newChat();

  await sendTo(rig.server, chat, "say hello");
  await settle(rig.server, chat, events);

  const id = `entry_${crypto.randomUUID()}` satisfies Params<"chats.compact">["id"];
  const { entry } = await rig.server.call("chats.compact", { chat, id });

  expect(entry).toMatchObject({ id, message: { role: "compaction" } });
});

test("delegation runs child chats synchronously, in background, and via await", async () => {
  const sync = await newChat();

  await sendTo(rig.server, sync.chat, "delegate say inner work; say inner done");
  const synced = await settle(rig.server, sync.chat, sync.events);

  expect(synced.run.status).toBe("completed");
  expect(synced.landed).toEqual([
    "user: delegate say inner work; say inner done",
    String.raw`assistant: delegate {"task":"say inner work\nsay inner done"}`,
    "tool ok: inner done",
    "assistant: Ran `delegate`: inner done",
  ]);
  expect(await transcript(rig.server, await readChild(sync.chat))).toEqual([
    "user: say inner work\nsay inner done",
    "assistant: inner work",
    "assistant: inner done",
  ]);

  const bg = await newChat();
  const statuses = new Map<string, string | undefined>();
  let reported = false;

  await sendTo(rig.server, bg.chat, "background say from behind\nsay in front");
  while (!reported || [...statuses.values()].some((status) => status !== "completed")) {
    const event = await bg.events.next();

    reported ||= event.turns?.some((turn) => turn.from !== undefined);
    for (const changed of event.runs ?? []) statuses.set(changed.id, changed.status);
  }

  const bgLanded = await transcript(rig.server, bg.chat);
  const bgChild = await readChild(bg.chat);
  const report = bgLanded.indexOf(`user from ${bgChild}: from behind`);

  expect(bgLanded).toContain("assistant: in front");
  expect(report).toBeGreaterThanOrEqual(0);
  expect(bgLanded[report + 1]).toBe("assistant: Report received: from behind");

  const waiting = await newChat();
  let waitedOn: string | undefined;

  await sendTo(rig.server, waiting.chat, "background sleep 1; say from behind\nawait");
  for (;;) {
    const event = await waiting.events.next();
    const wait = event.runs?.at(-1)?.waiting;

    if (wait?.on === "subagent") waitedOn ??= wait.chat;
    if (ended(event) !== undefined) break;
  }

  const awaitedChild = await readChild(waiting.chat);

  expect(waitedOn).toBe(awaitedChild);
  expect((await transcript(rig.server, waiting.chat)).at(-1)).toBe(
    `assistant: Ran \`await ${awaitedChild}\`: from behind`,
  );
});

test("a stop during sleep takes the unanswered run back and aborts the engine", async () => {
  const { chat, events } = await newChat();
  let running: IdRun | undefined;

  await sendTo(rig.server, chat, "sleep 60");
  while (running === undefined) {
    const latest = (await events.next()).runs?.[0];

    if (latest?.status === "running") running = latest.id;
  }

  await rig.server.call("runs.stop", { chat, run: running });

  const read = await rig.server.call("chats.read", { chat });

  expect(read.runs ?? []).toEqual([]);
  await expect.poll(() => runsAbortedUnderTheEngine).toContain(running);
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
      expect(Date.parse(retry.until)).toBeGreaterThanOrEqual(sent + 1000);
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
