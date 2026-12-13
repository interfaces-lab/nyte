import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, test } from "vitest";
import type { ModelsProvider } from "@nyte-ai/sdk/server";
import { harnessEngine } from "../src/harness/engine.ts";
import { pi, PI_ARGS } from "../src/harness/pi.ts";
import { sendTo, settle } from "./chats.ts";
import {
  editAndSettle,
  lastUserEntry,
  runningTool,
  tempFolder,
  watchBlocked,
} from "./fixtures/harness-chats.ts";
import type { Blocked } from "./fixtures/harness-chats.ts";
import { SERVER_START_MS, startRig } from "./rig.ts";
import type { Rig } from "./rig.ts";

const FAKE_PI = fileURLToPath(new URL("fixtures/fake-pi-rpc.mjs", import.meta.url));

const FOLDER = mkdtempSync(join(tmpdir(), "nyte-fake-pi-"));

const LOG = join(FOLDER, "pi.jsonl");

const SESSIONS = join(FOLDER, "sessions");

const ENV = { ...process.env, FAKE_PI_LOG: LOG, FAKE_PI_SESSIONS: SESSIONS };

let rig: Rig;

let blocked: Blocked;

let listed: ModelsProvider;

interface Read {
  readonly argv?: string[];
  readonly tools?: string;
  readonly token?: boolean;
  readonly id?: string;
  readonly type?: string;
  readonly [field: string]: unknown;
}

function read(): Read[] {
  return readFileSync(LOG, "utf8")
    .split("\n")
    .filter((line) => line !== "")
    .map((line): Read => JSON.parse(line));
}

const starts = (): Read[] =>
  read().filter((record) => record.argv !== undefined && !record.argv.includes("--no-session"));

const commands = (type: string): Read[] => read().filter((record) => record.type === type);

const model = (id = "fake/small") => ({ provider: "pi-cli", id });

beforeAll(async () => {
  mkdirSync(SESSIONS);
  writeFileSync(LOG, "");
  rig = await startRig((link) => [
    harnessEngine({
      link,
      env: ENV,
      harnesses: [pi({ executable: FAKE_PI })],
      log: () => undefined,
    }),
  ]);
  blocked = watchBlocked(rig);

  const providers = await rig.published((published) =>
    published.some((provider) => provider.id === "pi-cli"),
  );
  const found = providers.find((provider) => provider.id === "pi-cli");

  if (found === undefined) throw new Error("Pi wasn't published.");
  listed = found;
}, SERVER_START_MS);

afterAll(async () => {
  blocked.stop();
  await rig.stop();
});

test("Pi installed with a provider signed in is listed with its models as provider/id", () => {
  expect(listed).toMatchObject({
    kind: "harness",
    name: "Pi",
    configured: true,
    sign_in: [],
    accounts: [],
  });
  expect(listed.models).toEqual([
    {
      id: "fake/small",
      name: "Fake Small",
      context_window: 200_000,
      max_tokens: 64_000,
      images: true,
      thinking: ["off", "minimal", "low", "medium", "high", "xhigh"],
      default_thinking: "medium",
      steer: true,
    },
    {
      id: "fake/org/large",
      name: "Fake Large",
      context_window: 100_000,
      max_tokens: 8000,
      steer: true,
    },
  ]);
});

test("Pi with no provider signed in, or not installed, isn't listed, and the log says why", async () => {
  const lines: string[] = [];
  const signedOut = harnessEngine({
    env: { ...ENV, FAKE_PI_SIGNED_OUT: "1" },
    harnesses: [pi({ executable: FAKE_PI })],
    log: (line) => lines.push(line),
  });
  const missing = harnessEngine({
    harnesses: [pi({ executable: "/nonexistent/pi" })],
    log: (line) => lines.push(line),
  });

  await signedOut.refresh(AbortSignal.timeout(10_000));
  await missing.refresh(AbortSignal.timeout(10_000));

  expect(signedOut.list().providers).toEqual([]);
  expect(missing.list().providers).toEqual([]);
  expect(lines).toEqual([
    expect.stringContaining(
      "Pi's models of fake aren't listed: its sign-in is invalid. Run `pi auth login fake`",
    ),
    expect.stringContaining("Pi has no provider it can use."),
    expect.stringContaining("Pi isn't installed."),
  ]);
});

test("a turn with every listed model lands thinking, text, the command and its output in order", async () => {
  for (const offered of listed.models) {
    const { chat, events } = await rig.newChat({ model: model(offered.id), folder: tempFolder() });

    writeFileSync(LOG, "");
    const { landed, run } = await rig.ask(chat, events, `hello ${offered.id}`);
    const slash = offered.id.indexOf("/");

    expect(run.status).toBe("completed");
    expect(landed).toEqual([
      `user: hello ${offered.id}`,
      'assistant: (thinking Let me run it.) Running it. bash {"command":"echo hi"}',
      "tool ok: hi\n",
      `assistant: Answered: hello ${offered.id}`,
    ]);
    expect(commands("set_model").at(-1)).toMatchObject({
      provider: offered.id.slice(0, slash),
      modelId: offered.id.slice(slash + 1),
    });
    expect(run.usage).toMatchObject({ input: 60, output: 30, cache_read: 15, cache_write: 3 });
  }
});

test("Pi is started with no flag for access or for trust, with Nyte's tools beside its own, and no approval reaches the owner", async () => {
  const folder = tempFolder();
  const { chat, events } = await rig.newChat({ model: model(), folder, thinking: "max" });

  writeFileSync(LOG, "");
  const { run } = await rig.ask(chat, events, "run something");
  const [started] = starts();
  const argv = started?.argv ?? [];
  const extension = argv[argv.indexOf("--extension") + 1] ?? "";

  expect(run.status).toBe("completed");
  expect(argv.slice(0, PI_ARGS.length)).toEqual(["--mode", "rpc"]);
  expect(argv).not.toContain("--approve");
  expect(argv).not.toContain("--no-approve");
  expect(argv[argv.indexOf("--session-id") + 1]).toMatch(/^[0-9a-f-]{36}$/u);
  expect(extension.startsWith(tmpdir())).toBe(true);
  expect(readFileSync(extension, "utf8")).toContain('pi.registerMcpServer("nyte"');
  expect(started?.tools).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/u);
  expect(started?.token).toBe(true);
  expect(commands("set_thinking_level").map((command) => command["level"])).toEqual(["xhigh"]);
  expect(commands("extension_ui_response")).toEqual([
    { type: "extension_ui_response", id: "ui-1", confirmed: true },
  ]);
  expect(blocked.records).toEqual([]);
});

test("a chat that may use only some tools is refused", async () => {
  const { chat, events } = await rig.newChat({
    model: model(),
    folder: tempFolder(),
    tools: ["read"],
  });

  writeFileSync(LOG, "");
  const { run } = await rig.ask(chat, events, "hello");

  expect(run).toMatchObject({
    status: "failed",
    error: expect.stringContaining("Pi runs its own tools, which Nyte can't hold back"),
  });
  expect(read()).toEqual([]);
});

test("a second turn goes on in the same session, and an edited history starts a fresh one with the replay", async () => {
  const { chat, events } = await rig.newChat({ model: model(), folder: tempFolder() });

  writeFileSync(LOG, "");
  await rig.ask(chat, events, "first");
  await rig.ask(chat, events, "second");

  expect(starts(), JSON.stringify(read().map((record) => record.argv ?? record.type))).toHaveLength(
    1,
  );
  expect(commands("prompt").map((command) => command["message"])).toEqual(["first", "second"]);

  await editAndSettle(rig, chat, events, await lastUserEntry(rig, chat), "second again");
  const [one, two] = starts().map((start) => start.argv ?? []);

  expect(two).toBeDefined();
  expect(two?.[two.indexOf("--session-id") + 1]).not.toBe(one?.[one.indexOf("--session-id") + 1]);
  expect(commands("prompt").at(-1)?.["message"]).toMatch(
    /^This conversation started in another session[\s\S]*User: first[\s\S]*second again$/u,
  );
});

test("a message sent while Pi works is steered into its run", async () => {
  const { chat, events } = await rig.newChat({ model: model(), folder: tempFolder() });

  writeFileSync(LOG, "");
  await sendTo(rig.server, chat, "hold on");
  await runningTool(events);
  await sendTo(rig.server, chat, "and also this");

  const { landed, run } = await settle(rig.server, chat, events);

  expect(run.status).toBe("completed");
  expect(commands("steer").map((command) => command["message"])).toEqual(["and also this"]);
  expect(commands("prompt")).toHaveLength(1);
  expect(landed.at(-1)).toBe("assistant: Answered: and also this");
});

test("Stop aborts Pi, the run reads stopped, and the next turn starts a fresh session", async () => {
  const { chat, events } = await rig.newChat({ model: model(), folder: tempFolder() });

  writeFileSync(LOG, "");
  await sendTo(rig.server, chat, "sleep a while");
  const run = await runningTool(events);

  await rig.server.call("runs.stop", { chat, run });

  expect((await rig.server.call("chats.read", { chat })).runs?.at(-1)?.status).toBe("stopped");
  expect(commands("abort")).toHaveLength(1);
  await settle(rig.server, chat, events);

  await sendTo(rig.server, chat, "again");
  const after = await settle(rig.server, chat, events);
  const [one, two] = starts().map((start) => start.argv ?? []);

  expect(after.run.status).toBe("completed");
  expect(two?.[two.indexOf("--session-id") + 1]).not.toBe(one?.[one.indexOf("--session-id") + 1]);
  expect(commands("prompt").at(-1)?.["message"]).toMatch(/User: sleep a while[\s\S]*again$/u);
});

test("a turn whose sign-in expired fails as a sign-in failure", async () => {
  const { chat, events } = await rig.newChat({ model: model(), folder: tempFolder() });
  const { run } = await rig.ask(chat, events, "fail");

  expect(run).toMatchObject({
    status: "failed",
    error: "Pi ended the turn with an error: OAuth refresh failed for fake: Refresh token expired",
    failure: "auth",
  });
});

test("a question an extension asks reaches the owner, and the answer goes back", async () => {
  const { chat, events } = await rig.newChat({ model: model(), folder: tempFolder() });
  const shown = blocked.next();

  await sendTo(rig.server, chat, "ask me");
  const question = await shown;

  expect(question).toMatchObject({ kind: "question", msg: "Pick a color", chat });
  await rig.server.call("activity.act", { id: question.id, action: "option_1" });

  const { landed, run } = await settle(rig.server, chat, events);

  expect(run.status).toBe("completed");
  expect(landed.at(-1)).toBe("assistant: You chose Blue");
});

test(
  "a session closed while idle is resumed from its checkpoint",
  async () => {
    const idle = await startRig((link) => [
      harnessEngine({
        link,
        env: ENV,
        harnesses: [pi({ executable: FAKE_PI })],
        idleMs: 0,
        log: () => undefined,
      }),
    ]);

    try {
      await idle.published((published) => published.some((provider) => provider.id === "pi-cli"));
      const { chat, events } = await idle.newChat({ model: model(), folder: tempFolder() });

      writeFileSync(LOG, "");
      await idle.ask(chat, events, "first");
      await idle.ask(chat, events, "second");
      const [one, two] = starts().map((start) => start.argv ?? []);

      expect(two).toBeDefined();
      expect(two?.[two.indexOf("--session-id") + 1]).toBe(one?.[one.indexOf("--session-id") + 1]);
      expect(commands("prompt").map((command) => command["message"])).toEqual(["first", "second"]);
    } finally {
      await idle.stop();
    }
  },
  SERVER_START_MS,
);
