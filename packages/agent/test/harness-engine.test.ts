import { randomUUID, randomUUIDv7 } from "node:crypto";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import type { IdChat, Server } from "@nyte-ai/sdk/server";
import type { AgentPrompt } from "../src/agents/prompt.ts";
import { UndeliveredError } from "../src/agents/rpc-process.ts";
import { harnessEngine } from "../src/harness/engine.ts";
import type {
  Harness,
  HarnessSession,
  SessionOptions,
  SubagentStart,
  TurnSink,
} from "../src/harness/harness.ts";
import { tempFolder } from "./agents.ts";
import { sendTo, settle, transcript } from "./chats.ts";
import { parseJson, untilAborted } from "../src/read.ts";
import { SERVER_START_MS, startRig } from "./rig.ts";
import type { Rig } from "./rig.ts";

const WAITS = "wait";
const REFUSED_MODEL = "refused";
const SLOW_MODEL = "slow";
const SUBAGENT: SubagentStart = { title: "Parser", task: "Fix the parser", background: true };

type Leaves = "before the message" | "with the message";

interface FakeSession extends HarnessSession {
  readonly options: SessionOptions;
  readonly prompts: AgentPrompt[];
  readonly steers: string[];
  steering: "taken" | "refused" | "lost" | "unanswered";
  readonly compactedWith: string[];
  working: boolean;
  exited: boolean;
  leaves: Leaves | undefined;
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

function openFake(options: SessionOptions, tracksAt: boolean): FakeSession {
  const id = options.resume?.kind === "continue" ? options.resume.session : randomUUID();
  let model = options.model.id;
  let lastAt: string | undefined;
  let turnCount = 0;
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
    get at() {
      return lastAt;
    },
    options,
    prompts: [],
    steers: [],
    steering: "taken",
    compactedWith: [],
    working: true,
    exited: false,
    leaves: leavesNext,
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
      void shown?.writer.flush();
    },
    async configure(requested) {
      if (requested.id === SLOW_MODEL) await finishes(WAITS);
      if (requested.id === REFUSED_MODEL) throw new Error("The model was refused.");
      model = requested.id;
    },
    async prompt(input: AgentPrompt, sink: TurnSink) {
      const { writer } = sink;

      if (session.leaves !== undefined) {
        session.exited = true;
        if (session.leaves === "before the message") throw new UndeliveredError("It has gone.");
      }
      shown = sink;
      session.prompts.push(input);
      if (session.exited) throw new Error("It exited before it was done.");
      if (input.text.startsWith("write")) {
        writer.text(`Started ${input.text}`);
        void writer.flush();
      }
      if (await finishes(input.text)) {
        if (tracksAt) lastAt = `${id}-at-${++turnCount}`;
        writer.text(`Answered: ${input.text}`);
      }
    },
    async follow({ writer }) {
      writer.text(said.join(" "));
      writer.usage({ input: 1, output: 1, cache_read: 0 });
      said = [];
    },
    async steer({ text }) {
      session.steers.push(text);
      if (session.steering === "lost") throw new Error("It exited before it was done.");
      if (session.steering === "unanswered") return new Promise(() => undefined);

      return session.steering === "taken";
    },
    async compact(focus) {
      session.compactedWith.push(model);
      await finishes(focus);

      return focus === "say nothing" ? "" : "What was kept.";
    },
    title: async ({ text }) =>
      text.includes("What is this chat about?") ? "Named by the agent" : undefined,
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
    kind: "ready",
    models: ["small", "big", REFUSED_MODEL, SLOW_MODEL].map((model) => ({
      id: model,
      name: model,
    })),
  }),
  async open(options) {
    if (failsToOpen) throw new Error("It doesn't start.");
    if (forgets && options.resume !== undefined) throw new Error("It knows no such session.");
    if (opensSlowly) {
      started.resolve();
      await untilAborted(new Promise<never>(() => undefined), options.signal);
    }

    return openFake(options, id === "forking");
  },
});

let refusesHold = false;
let refusesWriteBlob = false;
let savedCheckpoint = "{}";
let opensSlowly = false;
let failsToOpen = false;
let forgets = false;
let runSignal: AbortSignal | undefined;
let leavesNext: Leaves | undefined;
let beforeHold: (() => Promise<void>) | undefined;
let checkpointSaved: (() => Promise<void>) | undefined;
let rig: Rig;

const holdsLate = (server: Server): Server => ({
  ...server,
  async *watch(method, params, options) {
    if (method === "runs.hold" && beforeHold) {
      const held = beforeHold;
      beforeHold = undefined;
      await held();
    }
    return yield* server.watch(method, params, options);
  },
});

beforeEach(() => {
  refusesHold = false;
  refusesWriteBlob = false;
  opensSlowly = false;
  failsToOpen = false;
  forgets = false;
  leavesNext = undefined;
  beforeHold = undefined;
  checkpointSaved = undefined;
});

beforeAll(async () => {
  rig = await startRig((link) => {
    const engine = harnessEngine({
      link: { ...link, server: async (signal) => holdsLate(await link.server(signal)) },
      harnesses: [fakeHarness("one"), fakeHarness("two"), fakeHarness("forking")],
      idleMs: 50,
      log: () => undefined,
    });

    return [
      {
        ...engine,
        run(turn, signal) {
          runSignal = signal;

          return engine.run(
            {
              ...turn,
              ...(refusesHold
                ? { hold: () => Promise.reject(new Error("The hold was refused.")) }
                : {}),
              async writeBlob(name, value, callSignal) {
                if (!name.startsWith("sessions/")) return turn.writeBlob(name, value, callSignal);
                if (refusesWriteBlob) throw new Error("The blob write was refused.");
                await turn.writeBlob(name, value, callSignal);
                savedCheckpoint = value;
                await checkpointSaved?.();
              },
            },
            signal,
          );
        },
      },
    ];
  });
  await rig.published((providers) => providers.some((provider) => provider.id === "forking"));
}, SERVER_START_MS);

afterAll(() => rig.stop());

const model = (provider: string, id = "small") => ({ provider, id });

async function begin(provider = "one") {
  const { chat, events } = await rig.newChat({ model: model(provider), folder: tempFolder() });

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

// WARNING: the server has a run stopping before its engine is told, and until then the engine goes on.
async function engineToldToStop(): Promise<void> {
  const signal = runSignal;

  if (signal === undefined) throw new Error("No run was started.");
  if (signal.aborted) return;
  await new Promise((resolve) => {
    signal.addEventListener("abort", resolve, { once: true });
  });
}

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
  expect(sessions.at(-1)?.options.resume).toEqual({ kind: "continue", session: session.id });
  expect(sessions.at(-1)?.prompts).toEqual([{ text: "third", images: [], context: undefined }]);
});

test("an agent names a chat beside its run, and a title the owner gave stays", async () => {
  const title = async (chat: IdChat) => (await rig.server.call("chats.read", { chat })).chat.title;
  const untitled = await rig.newChat({ model: model("one"), folder: tempFolder() });
  const named = await rig.newChat({ model: model("one"), folder: tempFolder(), title: "Mine" });

  await rig.ask(untitled.chat, untitled.events, "What is this chat about?");
  await expect.poll(() => title(untitled.chat)).toBe("Named by the agent");
  await rig.ask(named.chat, named.events, "What is this chat about?");
  expect(await title(named.chat)).toBe("Mine");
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

const retry = async (chat: IdChat): Promise<void> => {
  const { runs } = await rig.server.call("chats.read", { chat });

  await rig.server.call("runs.retry", { chat, run: runs.at(-1)?.id ?? "run_" });
};

test("a message an agent was gone for goes to another session in the same run", async () => {
  const { chat, events, session } = await begin();

  session.leaves = "before the message";
  const { run } = await rig.ask(chat, events, "second");

  expect(run.status).toBe("completed");
  expect(session.prompts.map(({ text }) => text)).toEqual(["first"]);
  expect(sessions.at(-1)?.options.resume).toEqual({ kind: "continue", session: session.id });
  expect(sessions.at(-1)?.prompts).toEqual([{ text: "second", images: [], context: undefined }]);
});

test("a message an agent took before it exited goes to no other session, and Try Again says it was cut off", async () => {
  const { chat, events, session } = await begin();
  const opened = sessions.length;

  session.leaves = "with the message";
  expect((await rig.ask(chat, events, "second")).run.status).toBe("failed");
  expect(sessions).toHaveLength(opened);

  leavesNext = "before the message";
  await retry(chat);
  await status(chat, "failed");
  leavesNext = undefined;
  await retry(chat);
  await status(chat, "completed");
  expect(sessions.at(-1)?.prompts.at(-1)?.text).toContain("You were cut off");
});

async function followedUp(steering: FakeSession["steering"]) {
  const { chat, events, session } = await begin();

  session.steering = steering;
  await sendsWaiting(chat);
  await sendTo(rig.server, chat, "and this");
  await expect.poll(() => session.steers).toEqual(["and this"]);
  session.exited = true;
  session.release();
  const { landed, run } = await settle(rig.server, chat, events);

  expect(session.prompts.map(({ text }) => text)).toEqual(["first", WAITS]);

  return { landed, run, session };
}

test("an agent that declines a steer receives it with later messages once, in order", async () => {
  const { chat, events, session } = await begin();
  session.steering = "refused";
  await sendsWaiting(chat);
  await sendTo(rig.server, chat, "second");
  await expect.poll(() => session.steers).toEqual(["second"]);
  await sendTo(rig.server, chat, "third");
  session.release();
  const { run } = await settle(rig.server, chat, events);

  expect(run.status).toBe("completed");
  expect(session.prompts.map(({ text }) => text)).toEqual(["first", WAITS, "second\n\nthird"]);
});

test("a second message an agent was gone for goes to another session in the same run", async () => {
  const { landed, run, session } = await followedUp("refused");

  expect(run.status).toBe("completed");
  expect(sessions.at(-1)?.options.resume).toEqual({ kind: "continue", session: session.id });
  expect(sessions.at(-1)?.prompts).toEqual([{ text: "and this", images: [], context: undefined }]);
  expect(landed).toEqual(
    expect.arrayContaining([
      "user: wait",
      "assistant: Answered: wait",
      "user: and this",
      "assistant: Answered: and this",
    ]),
  );
});

test("a session that can't be resumed is told what was said before the second message, once", async () => {
  forgets = true;
  const { run } = await followedUp("refused");
  const [prompt] = sessions.at(-1)?.prompts ?? [];

  expect(run.status).toBe("completed");
  expect(prompt.text).toBe("and this");
  expect(prompt.context).toMatch(/User: first[\s\S]*User: wait[\s\S]*Assistant: Answered: wait/u);
  expect(prompt.context).not.toContain("and this");
});

test("a second message that may have been steered into an agent before it exited goes to no other", async () => {
  const { run, session } = await followedUp("lost");

  expect(run.status).toBe("failed");
  expect(sessions.at(-1)).toBe(session);
});

test("Try Again sends the message itself when no agent got it, whichever agent answers now", async () => {
  const { chat, events } = await rig.newChat({ model: model("one"), folder: tempFolder() });

  failsToOpen = true;
  expect((await rig.ask(chat, events, "/review it")).run.status).toBe("failed");
  await retry(chat);
  await status(chat, "failed");

  failsToOpen = false;
  await rig.server.call("chats.update", { chat, model: model("two") });
  await retry(chat);
  await status(chat, "completed");
  expect(sessions.at(-1)?.prompts).toEqual([
    { text: "/review it", images: [], context: undefined },
  ]);
});

test("a session that summarizes with nothing fails with what to do about it", async () => {
  const { chat } = await begin();

  await expect(compact(chat, "say nothing")).rejects.toThrow(
    "answered with an empty summary, so the chat wasn't compacted. Try again, or compact with another model.",
  );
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

  await engineToldToStop();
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

  await engineToldToStop();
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
  expect(sessions.at(-1)?.options.resume).toEqual({ kind: "continue", session: session.id });
});

test("a Stop during the checkpoint write keeps the prompt from reaching the agent", async () => {
  const { chat, session } = await begin();
  const saved = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  checkpointSaved = () => {
    saved.resolve();
    return resume.promise;
  };
  await sendTo(rig.server, chat, "unwanted");
  await saved.promise;
  const stopping = stopRun(chat);
  await engineToldToStop();
  resume.resolve();
  await stopping;

  expect(session.prompts.map(({ text }) => text)).toEqual(["first"]);
  expect(parseJson(savedCheckpoint)).toHaveProperty("lastEntry");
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

test("a Stop ends the run though the agent never says whether it took what was steered in", async () => {
  const { chat, session } = await begin();

  session.steering = "unanswered";
  await sendsWaiting(chat);
  await sendTo(rig.server, chat, "and this");
  await expect.poll(() => session.steers).toEqual(["and this"]);
  session.release();

  expect((await stopRun(chat)).withdrawn?.map(({ text }) => text)).toEqual([WAITS, "and this"]);
});

test.for(["is prompted", "takes the run's model"])(
  "a Stop ends the run within the server's limit though an agent that %s answers nothing, not even that it closes",
  { timeout: 20_000 },
  async (doing) => {
    const { chat, session } = await begin();
    const begun = Promise.withResolvers<void>();
    const never = (): Promise<never> => {
      begun.resolve();

      return new Promise(() => undefined);
    };

    session.interrupt = never;
    session.close = never;
    if (doing === "is prompted") session.prompt = never;
    else session.configure = never;
    await sendTo(rig.server, chat, "work");
    await begun.promise;

    expect((await stopRun(chat)).withdrawn?.map(({ text }) => text)).toEqual(["work"]);
  },
);

test("editing a later message forks natively, and moving back to the earlier branch forks natively too", async () => {
  const { chat, events, session: first } = await begin("forking");
  const firstAt = first.at;

  await rig.ask(chat, events, "second");
  const secondAt = first.at;

  first.working = false;
  const { turns, head: secondReply } = await rig.server.call("chats.read", { chat });
  const secondUser = turns[1]?.id ?? "entry_";

  if (secondReply === undefined) throw new Error("No reply head was recorded.");

  await rig.server.call("chats.edit", {
    chat,
    entry: secondUser,
    id: `entry_${randomUUIDv7()}`,
    text: "second edited",
  });
  await lands(chat, "assistant: Answered: second edited");
  const forked = sessions.at(-1);

  expect(forked).not.toBe(first);
  expect(forked?.options.resume).toEqual({ kind: "fork", session: first.id, at: firstAt });
  expect(forked?.prompts).toEqual([{ text: "second edited", images: [], context: undefined }]);

  await rig.server.call("chats.move", { chat, entry: secondReply });
  await rig.ask(chat, events, "third on first branch");
  const resumed = sessions.at(-1);

  expect(resumed?.options.resume).toEqual({ kind: "fork", session: first.id, at: secondAt });
  expect(resumed?.prompts).toEqual([
    { text: "third on first branch", images: [], context: undefined },
  ]);
});

test("a Stop without background work preserves prior turns instead of erasing the checkpoint", async () => {
  const { chat, events, session: first } = await begin("forking");
  const firstAt = first.at;

  first.working = false;
  await sendsWaiting(chat);
  await stopRun(chat);
  await expect.poll(() => first.closed).toBe(true);

  await rig.ask(chat, events, "after stop");
  const forked = sessions.at(-1);

  expect(forked?.options.resume).toEqual({ kind: "fork", session: first.id, at: firstAt });
  expect(forked?.prompts).toEqual([{ text: "after stop", images: [], context: undefined }]);

  const fresh = await rig.newChat({ model: model("forking"), folder: tempFolder() });

  await sendsWaiting(fresh.chat);
  const turnOne = sessions.at(-1);

  if (turnOne === undefined) throw new Error("No session was opened.");
  turnOne.working = false;
  await stopRun(fresh.chat);
  await expect.poll(() => turnOne.closed).toBe(true);
  await rig.ask(fresh.chat, fresh.events, "retry first");
  expect(sessions.at(-1)?.options.resume).toBeUndefined();
});

test("a fallback compaction preserves earlier turns so moving back before it still forks natively", async () => {
  const { chat, events, session: first } = await begin("forking");
  const firstAt = first.at;
  const { head: firstReply } = await rig.server.call("chats.read", { chat });

  if (firstReply === undefined) throw new Error("No reply head was recorded.");

  await rig.ask(chat, events, "second");
  first.working = false;

  await rig.server.call("chats.update", { chat, model: model("two") });
  await rig.ask(chat, events, "other");
  await rig.server.call("chats.update", { chat, model: model("forking") });
  await compact(chat);
  await status(chat, "completed");

  await rig.server.call("chats.move", { chat, entry: firstReply });
  await rig.ask(chat, events, "back before compaction");
  const forked = sessions.at(-1);

  expect(forked?.options.resume).toEqual({ kind: "fork", session: first.id, at: firstAt });
  expect(forked?.prompts).toEqual([
    { text: "back before compaction", images: [], context: undefined },
  ]);
});

test("a run that never ends leaves no session to continue, only earlier turns to fork from", async () => {
  const { chat } = await begin("forking");

  expect(parseJson(savedCheckpoint)).toHaveProperty("lastEntry");
  await sendsWaiting(chat);
  const during = parseJson(savedCheckpoint);

  expect(during).not.toHaveProperty("lastEntry");
  expect(during?.turns).toHaveLength(1);
  await stopRun(chat);
});

test("a preflight dirty checkpoint write failure refuses to advance the native session", async () => {
  const { chat, events, session: first } = await begin("forking");
  refusesWriteBlob = true;
  const failed = await rig.ask(chat, events, "should not run");

  expect(failed.run.status).toBe("failed");
  expect(first.prompts.map(({ text }) => text)).toEqual(["first"]);
});
