import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, test } from "vitest";
import type { ModelsProvider } from "@nyte-ai/sdk/server";
import { claudeCode, ROOT_REFUSAL } from "../src/harness/claude-code.ts";
import { harnessEngine } from "../src/harness/engine.ts";
import { sendTo, settle } from "./chats.ts";
import { FAKE_CLAUDE_MODELS, fakeClaude } from "./fixtures/fake-claude-query.ts";
import {
  editAndSettle,
  lastUserEntry,
  running,
  tempFolder,
  watchBlocked,
} from "./fixtures/harness-chats.ts";
import type { Blocked } from "./fixtures/harness-chats.ts";
import { SERVER_START_MS, startRig } from "./rig.ts";
import type { Rig } from "./rig.ts";

const FAKE_CLAUDE = fileURLToPath(new URL("fixtures/fake-claude.mjs", import.meta.url));

const fake = fakeClaude();

let uid = 501;

let rig: Rig;

let blocked: Blocked;

let listed: ModelsProvider;

const claude = (model = "haiku") => ({ provider: "claude-code", id: model });

beforeAll(async () => {
  rig = await startRig((link) => [
    harnessEngine({
      link,
      harnesses: [claudeCode({ executable: FAKE_CLAUDE, query: fake.query, uid: () => uid })],
      log: () => undefined,
    }),
  ]);
  blocked = watchBlocked(rig);

  const providers = await rig.published((published) =>
    published.some((provider) => provider.id === "claude-code"),
  );
  const found = providers.find((provider) => provider.id === "claude-code");

  if (found === undefined) throw new Error("Claude Code wasn't published.");
  listed = found;
}, SERVER_START_MS);

afterAll(async () => {
  blocked.stop();
  await rig.stop();
});

test("Claude Code installed and signed in is listed with the models the SDK names, as a harness the agent signs in to", () => {
  expect(listed).toMatchObject({
    kind: "harness",
    name: "Claude Code",
    configured: true,
    sign_in: [],
    accounts: [],
  });
  expect(listed.models.map((model) => model.id)).toEqual(
    FAKE_CLAUDE_MODELS.map((model) => model.value),
  );
  expect(listed.models[0]).toMatchObject({
    name: "Haiku 5.5",
    thinking: ["low", "medium", "high"],
    default_thinking: "high",
    images: true,
    steer: true,
  });
});

test("Claude Code signed out, or not installed, isn't listed, and the log says why", async () => {
  const lines: string[] = [];
  const signedOut = harnessEngine({
    env: { ...process.env, FAKE_CLAUDE_SIGNED_OUT: "1" },
    harnesses: [claudeCode({ executable: FAKE_CLAUDE, query: fake.query, uid: () => 501 })],
    log: (line) => lines.push(line),
  });
  const missing = harnessEngine({
    harnesses: [claudeCode({ executable: "/nonexistent/claude", query: fake.query })],
    log: (line) => lines.push(line),
  });

  await signedOut.refresh(AbortSignal.timeout(10_000));
  await missing.refresh(AbortSignal.timeout(10_000));

  expect(signedOut.list().providers).toEqual([]);
  expect(missing.list().providers).toEqual([]);
  expect(lines).toEqual([
    expect.stringContaining("Claude Code isn't signed in. Run `claude` in a terminal and sign in"),
    expect.stringContaining("Claude Code isn't installed."),
  ]);
});

test("a turn with every listed model lands thinking, text, the tool call and its result in order", async () => {
  for (const model of listed.models) {
    const { chat, events } = await rig.newChat({ model: claude(model.id), folder: tempFolder() });
    const { landed, run } = await rig.ask(chat, events, `hello ${model.id}`);

    expect(run.status).toBe("completed");
    expect(landed).toEqual([
      `user: hello ${model.id}`,
      'assistant: (thinking Let me run it.) Running it. Bash {"command":"echo hi"}',
      "tool ok: hi",
      `assistant: Answered: hello ${model.id}`,
    ]);
    expect(run.usage).toMatchObject({ input: 10, output: 5, cache_read: 2, cache_write: 1 });
  }
});

test("Claude Code runs in full access with its own prompt, tools and settings, and no approval reaches the owner", async () => {
  const folder = tempFolder();
  const { chat, events } = await rig.newChat({ model: claude("opus"), folder, thinking: "max" });
  const { run } = await rig.ask(chat, events, "show me your settings");
  const options = fake.sessions.at(-1)?.options;

  expect(run.status).toBe("completed");
  expect(options).toMatchObject({
    permissionMode: "bypassPermissions",
    allowDangerouslySkipPermissions: true,
    systemPrompt: { type: "preset", preset: "claude_code" },
    tools: { type: "preset", preset: "claude_code" },
    settingSources: ["user", "project", "local"],
    pathToClaudeCodeExecutable: FAKE_CLAUDE,
    cwd: folder,
    model: "opus",
    effort: "max",
    includePartialMessages: true,
  });
  expect(options?.mcpServers?.["nyte"]).toEqual({
    type: "http",
    url: expect.stringMatching(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/u),
    headers: { Authorization: expect.stringMatching(/^Bearer [0-9a-f]{48}$/u) },
  });
  expect(options).not.toHaveProperty("allowedTools");
  expect(options).not.toHaveProperty("disallowedTools");
  expect(options?.env?.["NYTE_TREE"]).toMatch(/claude-code-/u);
  expect(options?.env?.["CLAUDE_AGENT_SDK_CLIENT_APP"]).toMatch(/^nyte\//u);
  expect(blocked.records).toEqual([]);
});

test("a chat that may use only some tools is refused", async () => {
  const { chat, events } = await rig.newChat({
    model: claude(),
    folder: tempFolder(),
    tools: ["read"],
  });
  const before = fake.sessions.length;
  const { run } = await rig.ask(chat, events, "hello");

  expect(run).toMatchObject({
    status: "failed",
    error: expect.stringContaining("Claude Code runs its own tools, which Nyte can't hold back"),
  });
  expect(fake.sessions.length).toBe(before);
});

test("a second turn goes on in the same session, and an edited history starts a fresh one with the replay", async () => {
  const { chat, events } = await rig.newChat({ model: claude(), folder: tempFolder() });

  await rig.ask(chat, events, "first");
  const session = fake.sessions.at(-1);

  await rig.ask(chat, events, "second");
  expect(fake.sessions.at(-1)).toBe(session);
  expect(session?.prompts).toEqual(["first", "second"]);

  const { landed } = await editAndSettle(
    rig,
    chat,
    events,
    await lastUserEntry(rig, chat),
    "second again",
  );
  const fresh = fake.sessions.at(-1);

  expect(fresh).not.toBe(session);
  expect(session?.closed).toBe(true);
  expect(fresh?.options.resume).toBeUndefined();
  expect(fresh?.prompts).toHaveLength(1);
  expect(fresh?.prompts[0]).toMatch(
    /^This conversation started in another session[\s\S]*User: first[\s\S]*Assistant: Answered: first[\s\S]*second again$/u,
  );
  expect(landed.at(-1)).toBe("assistant: Answered: second again");
});

test("a message sent while Claude Code works is steered into its turn", async () => {
  const { chat, events } = await rig.newChat({ model: claude(), folder: tempFolder() });
  const waiting = fake.waiting();

  await sendTo(rig.server, chat, "hold on");
  const session = await waiting;

  await sendTo(rig.server, chat, "and also this");
  await session.took(2);
  expect(session.prompts).toEqual(["hold on", "and also this"]);
  fake.release();

  const { landed, run } = await settle(rig.server, chat, events);

  expect(run.status).toBe("completed");
  expect(landed).toEqual([
    "user: hold on",
    "user: and also this",
    'assistant: Bash {"command":"hold"}',
    "tool ok: held",
    'assistant: Held. (thinking Let me run it.) Running it. Bash {"command":"echo hi"}',
    "tool ok: hi",
    "assistant: Answered: and also this",
  ]);
});

test("Stop interrupts Claude Code, the run reads stopped, and the next turn starts a fresh session", async () => {
  const { chat, events } = await rig.newChat({ model: claude(), folder: tempFolder() });
  const waiting = fake.waiting();

  await sendTo(rig.server, chat, "sleep a while");
  const run = await running(events);
  const session = await waiting;

  await rig.server.call("runs.stop", { chat, run });

  expect((await rig.server.call("chats.read", { chat })).runs?.at(-1)?.status).toBe("stopped");
  expect(session.interrupts).toBe(1);
  await session.closing;
  await settle(rig.server, chat, events);

  await sendTo(rig.server, chat, "again");
  const after = await settle(rig.server, chat, events);
  const fresh = fake.sessions.at(-1);

  expect(after.run.status).toBe("completed");
  expect(fresh).not.toBe(session);
  expect(fresh?.options.resume).toBeUndefined();
  expect(fresh?.prompts[0]).toMatch(/User: sleep a while[\s\S]*again$/u);
});

test("a compaction asks Claude Code for a summary in a session of its own, and the next turn starts from it", async () => {
  const { chat, events } = await rig.newChat({ model: claude(), folder: tempFolder() });

  await rig.ask(chat, events, "first");
  const session = fake.sessions.at(-1);
  const id = `entry_${crypto.randomUUID()}` as const;
  const { entry } = await rig.server.call("chats.compact", {
    chat,
    id,
    instructions: "Keep the numbers.",
  });
  const summarizer = fake.sessions.at(-1);

  expect(summarizer).not.toBe(session);
  expect(summarizer?.options.persistSession).toBe(false);
  expect(summarizer?.closed).toBe(true);
  expect(summarizer?.prompts[0]).toMatch(
    /^User: first[\s\S]*Write a summary[\s\S]*Keep the numbers\.$/u,
  );
  expect(entry).toMatchObject({ id, message: { role: "compaction" } });
  expect(JSON.stringify(entry.message)).toContain(
    "Answered: What the summary must keep in mind: Keep the numbers.",
  );
  expect(JSON.stringify(entry.message)).not.toContain("echo hi");
  await session?.closing;

  await settle(rig.server, chat, events);
  await sendTo(rig.server, chat, "after");
  const after = await settle(rig.server, chat, events);
  const fresh = fake.sessions.at(-1);

  expect(after.run.status).toBe("completed");
  expect(fresh).not.toBe(summarizer);
  expect(fresh?.options.resume).toBeUndefined();
  expect(fresh?.prompts[0]).toMatch(/Summary of what came before: [\s\S]*after$/u);
});

test("an API error fails the run with its class", async () => {
  const { chat, events } = await rig.newChat({ model: claude(), folder: tempFolder() });
  const { run } = await rig.ask(chat, events, "fail please");

  expect(run).toMatchObject({
    status: "failed",
    error: "Claude Code ended the turn with an error: API Error: 529 Overloaded",
    failure: "overloaded",
  });
});

test("run as root, Claude Code isn't started and the run says why", async () => {
  const { chat, events } = await rig.newChat({ model: claude(), folder: tempFolder() });
  const before = fake.sessions.length;

  uid = 0;

  try {
    const { run } = await rig.ask(chat, events, "hello");

    expect(run).toMatchObject({ status: "failed", error: ROOT_REFUSAL, failure: "runner" });
    expect(fake.sessions.length).toBe(before);

    const engine = harnessEngine({
      harnesses: [claudeCode({ executable: FAKE_CLAUDE, query: fake.query, uid: () => 0 })],
      log: () => undefined,
    });

    await engine.refresh(AbortSignal.timeout(10_000));
    expect(engine.list()).toEqual({
      providers: [],
      problems: [{ provider: "claude-code", message: ROOT_REFUSAL }],
    });
  } finally {
    uid = 501;
  }
});

test(
  "a session closed while idle is resumed from its checkpoint",
  async () => {
    const idle = await startRig((link) => [
      harnessEngine({
        link,
        harnesses: [claudeCode({ executable: FAKE_CLAUDE, query: fake.query })],
        idleMs: 0,
        log: () => undefined,
      }),
    ]);

    try {
      await idle.published((published) =>
        published.some((provider) => provider.id === "claude-code"),
      );
      const { chat, events } = await idle.newChat({ model: claude(), folder: tempFolder() });

      await idle.ask(chat, events, "first");
      const first = fake.sessions.at(-1);

      await first?.closing;
      await idle.ask(chat, events, "second");
      const resumed = fake.sessions.at(-1);

      expect(resumed).not.toBe(first);
      expect(resumed?.options.resume).toBe(first?.id);
      expect(resumed?.prompts).toEqual(["second"]);
    } finally {
      await idle.stop();
    }
  },
  SERVER_START_MS,
);
