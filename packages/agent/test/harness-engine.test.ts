import { randomUUID, randomUUIDv7 } from "node:crypto";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import type { IdChat, Server } from "@nyte-ai/sdk/server";
import type { AgentPrompt } from "../src/agents/prompt.ts";
import { harnessEngine } from "../src/harness/engine.ts";
import type {
  Harness,
  HarnessSession,
  SessionOptions,
  SubagentStart,
  TurnSink,
} from "../src/harness/harness.ts";
import { tempFolder } from "./agents.ts";
import { sendTo, transcript } from "./chats.ts";
import { untilAborted } from "../src/read.ts";
import { SERVER_START_MS, startRig } from "./rig.ts";
import type { Rig } from "./rig.ts";

const WAITS = "wait";
const REFUSED_MODEL = "refused";
const SLOW_MODEL = "slow";
const SUBAGENT: SubagentStart = { title: "Parser", task: "Fix the parser", background: true };

interface FakeSession extends HarnessSession {
  readonly options: SessionOptions;
  readonly prompts: AgentPrompt[];
  readonly steers: string[];
  readonly compactedWith: string[];
  working: boolean;
  exited: boolean;
  closed: boolean;
  release(): void;
  wakes(text: string): void;
  says(text: string): void;
}

const sessions: FakeSession[] = [];
let started = Promise.withResolvers<void>();

const waiting = (): Promise<void> => {
  started = Promise.withResolvers<void>();

  return started.promise;
};

function openFake(options: SessionOptions): FakeSession {
  const id = options.resume ?? randomUUID();
  let model = options.model.id;
  let said: string[] = [];
  let shown: TurnSink | undefined;
  let going = Promise.withResolvers<boolean>();
  const finishes = (text: string): boolean | Promise<boolean> => {
    going = Promise.withResolvers<boolean>();

    if (options.ephemeral === true || !text.includes(WAITS)) return true;
    started.resolve();

    return going.promise;
  };
  const session: FakeSession = {
    id,
    options,
    prompts: [],
    steers: [],
    compactedWith: [],
    working: true,
    exited: false,
    closed: false,
    get hasExited() {
      return session.exited || session.closed;
    },
    get busy() {
      return session.working || session.awake === true;
    },
    get awake() {
      return said.length > 0;
    },
    release: () => going.resolve(true),
    wakes(text) {
      said.push(text);
      options.events?.woke();
    },
    says(text) {
      shown?.writer.text(text);
      shown?.writer.flush();
    },
    async configure(requested) {
      if (requested.id === SLOW_MODEL) await finishes(WAITS);
      if (requested.id === REFUSED_MODEL) throw new Error("The model was refused.");
      model = requested.id;
    },
    async prompt(input: AgentPrompt, sink: TurnSink) {
      const { writer } = sink;

      shown = sink;
      session.prompts.push(input);
      if (input.text.startsWith("write")) {
        writer.text(`Started ${input.text}`);
        writer.flush();
      }
      if (await finishes(input.text)) writer.text(`Answered: ${input.text}`);
    },
    async follow({ writer }) {
      writer.text(said.join(" "));
      writer.usage({ input: 1, output: 1, cache_read: 0 });
      said = [];
    },
    async steer({ text }) {
      session.steers.push(text);

      return true;
    },
    async compact(focus) {
      session.compactedWith.push(model);
      await finishes(focus);

      return "What was kept.";
    },
    interrupt: async () => going.resolve(false),
    async close() {
      session.closed = true;
      going.resolve(false);
    },
  };

  sessions.push(session);

  return session;
}

const fakeHarness = (id: string): Harness => ({
  id,
  name: id,
  detect: async () => ({
    models: ["small", "big", REFUSED_MODEL, SLOW_MODEL].map((model) => ({
      id: model,
      name: model,
    })),
  }),
  async open(options) {
    if (opensSlowly) {
      started.resolve();
      await untilAborted(new Promise<never>(() => undefined), options.signal);
    }

    return openFake(options);
  },
});

let refusesHold = false;
let opensSlowly = false;
let beforeHold: (() => Promise<void>) | undefined;
let rig: Rig;

const holdsLate = (server: Server): Server =>
  Object.assign(Object.create(server), {
    async *watch(...asked: Parameters<Server["watch"]>) {
      const held = beforeHold;

      if (asked[0] === "runs.hold" && held !== undefined) {
        beforeHold = undefined;
        await held();
      }
      yield* server.watch(...asked);
    },
  });

beforeEach(() => {
  refusesHold = false;
  opensSlowly = false;
  beforeHold = undefined;
});

beforeAll(async () => {
  rig = await startRig((link) => {
    const engine = harnessEngine({
      link: { ...link, server: async (signal) => holdsLate(await link.server(signal)) },
      harnesses: [fakeHarness("one"), fakeHarness("two")],
      idleMs: 50,
      log: () => undefined,
    });

    return [
      {
        ...engine,
        run: (turn, signal) =>
          engine.run(
            refusesHold
              ? { ...turn, hold: () => Promise.reject(new Error("The hold was refused.")) }
              : turn,
            signal,
          ),
      },
    ];
  });
  await rig.published((providers) => providers.some((provider) => provider.id === "two"));
}, SERVER_START_MS);

afterAll(() => rig.stop());

const model = (provider: string, id = "small") => ({ provider, id });

async function begin() {
  const { chat, events } = await rig.newChat({ model: model("one"), folder: tempFolder() });

  await rig.ask(chat, events, "first");
  const session = sessions.at(-1);

  if (session === undefined) throw new Error("No session was opened.");

  return { chat, events, session };
}

async function sendsWaiting(chat: IdChat): Promise<void> {
  const waits = waiting();

  await sendTo(rig.server, chat, WAITS);
  await waits;
}

const lands = (chat: IdChat, line: string) =>
  expect.poll(() => transcript(rig.server, chat), { timeout: 5000 }).toContain(line);

async function reported(chat: IdChat, report: string): Promise<void> {
  await lands(chat, `assistant: ${report}`);
  await expect
    .poll(async () => (await rig.server.call("chats.read", { chat })).runs.at(-1)?.status)
    .not.toBe("running");
}

const status = (chat: IdChat, wanted: string) =>
  expect
    .poll(async () => (await rig.server.call("chats.read", { chat })).runs.at(-1)?.status)
    .toBe(wanted);

async function stopRun(chat: IdChat) {
  const { runs } = await rig.server.call("chats.read", { chat });

  return rig.server.call("runs.stop", { chat, run: runs.at(-1)?.id ?? "run_" });
}

const compact = (chat: IdChat, instructions?: string) =>
  rig.server.call("chats.compact", { chat, id: `entry_${randomUUIDv7()}`, instructions });

test("a session goes on after its prompt was stopped and taken back, warm or from its checkpoint", async () => {
  const { chat, events, session } = await begin();

  await sendsWaiting(chat);
  await sendTo(rig.server, chat, "and this");
  await expect.poll(() => session.steers).toEqual(["and this"]);
  expect((await stopRun(chat)).withdrawn?.map(({ text }) => text)).toEqual([WAITS, "and this"]);
  await rig.ask(chat, events, "second");
  expect(session.prompts.at(-1)).toEqual({ text: "second", images: [], context: undefined });

  await sendsWaiting(chat);
  await stopRun(chat);
  session.exited = true;
  await rig.ask(chat, events, "third");
  expect(sessions.at(-1)?.options.resume).toBe(session.id);
  expect(sessions.at(-1)?.prompts).toEqual([{ text: "third", images: [], context: undefined }]);
});

test("a message steered in just before a Stop is told to the agent with its next prompt", async () => {
  const { chat, events, session } = await begin();
  const steersThenStops = async (report: string): Promise<void> => {
    await sendTo(rig.server, chat, `write ${report}, then ${WAITS}`);
    await lands(chat, `assistant: Started write ${report}, then ${WAITS}`);
    await sendTo(rig.server, chat, "use tabs");
    await expect.poll(() => session.steers.at(-1)).toBe("use tabs");
    session.says("Went on.");
    await lands(chat, "assistant: Went on.");
    session.steers.length = 0;
    await stopRun(chat);
    session.wakes(report);
    await reported(chat, report);
  };

  await steersThenStops("One report.");
  await rig.ask(chat, events, "second");
  expect(session.prompts.at(-1)?.text).toBe("second");
  expect(session.prompts.at(-1)?.context).toContain("User: use tabs");
  expect(session.prompts.at(-1)?.context).not.toContain("Started");

  await steersThenStops("Another report.");
  await compact(chat);
  expect(session.compactedWith).toEqual([]);
  expect(sessions.at(-1)?.prompts.at(-1)?.text).toContain("use tabs");
});

test("an agent's own turn lands in a chat that went on with another agent, and it is told what it missed", async () => {
  const { chat, events, session } = await begin();

  await rig.server.call("chats.update", { chat, model: model("two") });
  await sendsWaiting(chat);
  session.wakes("The report.");
  sessions.at(-1)?.release();
  await reported(chat, "The report.");
  session.wakes("Another report.");
  await reported(chat, "Another report.");
  const { entries } = await rig.server.call("usage.list", { zone: "UTC" });

  expect(
    entries.filter((entry) => entry.chat === chat).map((entry) => entry.model.provider),
  ).toEqual(["one"]);

  await rig.server.call("chats.update", { chat, model: model("one") });
  await rig.ask(chat, events, "third");
  expect(session.prompts.at(-1)?.context).toContain(`User: ${WAITS}`);
  expect(
    (await transcript(rig.server, chat)).filter((line) => line.endsWith("The report.")),
  ).toHaveLength(1);
  session.working = false;
  await expect.poll(() => session.closed).toBe(true);
});

test("a session whose chat was deleted closes once its agent goes on by itself", async () => {
  const { chat, session } = await begin();

  await rig.server.call("chats.delete", { chat });
  session.wakes("Too late.");
  await expect.poll(() => session.closed).toBe(true);
});

test("a run that fails before its prompt leaves the session as it was", async () => {
  const { chat, events, session } = await begin();

  await rig.server.call("chats.update", { chat, model: model("one", REFUSED_MODEL) });
  expect((await rig.ask(chat, events, "refused")).run.status).toBe("failed");
  await rig.server.call("chats.update", { chat, model: model("one") });
  refusesHold = true;
  expect((await rig.ask(chat, events, "not held")).run.status).toBe("failed");
  await expect(compact(chat)).rejects.toThrow("The hold was refused.");
  refusesHold = false;
  expect(session.closed).toBe(false);
  await rig.ask(chat, events, "second");
  expect(session.prompts.at(-1)?.text).toBe("second");
  expect(session.prompts.at(-1)?.context).toContain("User: not held");
});

test("a session compacts with the model chosen now, and what its agent began meanwhile is followed", async () => {
  const { chat, events, session } = await begin();

  await rig.server.call("chats.update", { chat, model: model("one", "big") });
  let waits = waiting();
  const compacted = compact(chat, WAITS);

  await waits;
  expect(session.compactedWith).toEqual(["big"]);
  session.wakes("The report.");
  session.release();
  await compacted;
  await reported(chat, "The report.");

  await rig.server.call("chats.update", { chat, model: model("one", SLOW_MODEL) });
  waits = waiting();
  const unwanted = expect(compact(chat, "unwanted")).rejects.toThrow();

  await waits;
  const stopping = stopRun(chat);

  await status(chat, "stopping");
  session.release();
  await stopping;
  await unwanted;
  expect(session.compactedWith).toEqual(["big"]);
  await rig.server.call("chats.update", { chat, model: model("one") });

  waits = waiting();
  const stopped = expect(compact(chat, WAITS)).rejects.toThrow();

  await waits;
  session.wakes("Another report.");
  await stopRun(chat);
  await stopped;
  await reported(chat, "Another report.");
  await rig.ask(chat, events, "second");
  expect(session.prompts.at(-1)).toEqual({ text: "second", images: [], context: undefined });
});

test("a Stop before the agent has the message keeps it from the agent, and its session as it was", async () => {
  const { chat, events, session } = await begin();
  let waits = waiting();

  await rig.server.call("chats.update", { chat, model: model("one", SLOW_MODEL) });
  await sendTo(rig.server, chat, "unwanted");
  await waits;
  const stopped = stopRun(chat);

  await status(chat, "stopping");
  session.release();
  await stopped;
  expect(session.prompts.map(({ text }) => text)).toEqual(["first"]);

  session.working = false;
  await expect.poll(() => session.closed).toBe(true);
  opensSlowly = true;
  waits = waiting();
  await rig.server.call("chats.update", { chat, model: model("one") });
  await sendTo(rig.server, chat, "unwanted too");
  await waits;
  await stopRun(chat);
  opensSlowly = false;
  await rig.ask(chat, events, "second");
  expect(sessions.at(-1)?.options.resume).toBe(session.id);
});

test("a session at work stays open whatever its chat did with another agent", async () => {
  const { chat, events, session } = await begin();
  const sends = async (provider: string, text: string): Promise<void> => {
    await rig.server.call("chats.update", { chat, model: model(provider) });
    await rig.ask(chat, events, text);
  };

  await sends("two", "elsewhere");
  await rig.server.call("chats.update", { chat, model: model("one") });
  await compact(chat);
  await sends("two", "elsewhere again");
  await compact(chat);
  await sends("one", "back");

  expect(session.closed).toBe(false);
  expect(session.prompts.at(-1)?.text).toBe("back");
  expect(session.prompts.at(-1)?.context).toContain("What was kept.");
});

test("editing the first message starts afresh, whatever the session still works on", async () => {
  const { chat, session } = await begin();
  const { turns } = await rig.server.call("chats.read", { chat });

  await rig.server.call("chats.edit", {
    chat,
    entry: turns[0]?.id ?? "entry_",
    id: `entry_${randomUUIDv7()}`,
    text: "instead",
  });
  await lands(chat, "assistant: Answered: instead");

  expect(session.prompts.map(({ text }) => text)).toEqual(["first"]);
  expect(session.closed).toBe(true);
});

test("a turn the agent began by itself is followed though its first run was stopped at once", async () => {
  const { chat, session } = await begin();

  beforeHold = async () => {
    await stopRun(chat);
  };
  session.wakes("The report.");
  await reported(chat, "The report.");
});

test("a subagent goes on in its chat after a Stop there, and after the owner's own run there", async () => {
  const { chat, session } = await begin();
  const start = () => {
    const subagent = session.options.events?.subagent("task", SUBAGENT);

    if (subagent === undefined) throw new Error("The session has no events.");

    return subagent;
  };
  const first = start();
  const child = (await first.opened) ?? "chat_";

  first.writer.text("A start.");
  first.end({ told: false });
  await lands(chat, `user from ${child}: A start.`);
  const stopped = start();

  expect(await stopped.opened).toBe(child);
  await status(child, "running");
  stopped.writer.text("Half of it.");
  await expect
    .poll(async () => (await rig.server.call("chats.read", { chat: child })).live?.items)
    .toHaveLength(1);
  await stopRun(child);
  expect((await transcript(rig.server, child)).at(-1)).toBe("assistant: Half of it.");

  const resumed = start();

  resumed.writer.text("All of it.");
  resumed.end({ told: false });
  await lands(chat, `user from ${child}: All of it.`);

  await sendsWaiting(child);
  const again = start();

  again.writer.text("And more.");
  again.end({ told: false });
  expect(await again.opened).toBe(child);
  sessions.at(-1)?.release();
  await lands(chat, `user from ${child}: And more.`);
});
