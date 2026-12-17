import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, test } from "vitest";
import type {
  ActivityRecord,
  ChatsMessage,
  IdChat,
  IdEntry,
  IdRun,
  ModelsProvider,
  Params,
} from "@nyte-ai/sdk/server";
import {
  claudeCode,
  describeInnerCall,
  readToolEdits,
  ROOT_REFUSAL,
} from "../src/harness/claude-code.ts";
import { codex, FULL_ACCESS_APPROVALS } from "../src/harness/codex.ts";
import { harnessEngine } from "../src/harness/engine.ts";
import { sendTo, settle } from "./chats.ts";
import type { Events } from "./chats.ts";
import { FAKE_CLAUDE_MODELS, fakeClaude } from "./fixtures/fake-claude-query.ts";
import { SERVER_START_MS, startRig } from "./rig.ts";
import type { Rig } from "./rig.ts";

const FAKE_CLAUDE = fileURLToPath(new URL("fixtures/fake-claude.mjs", import.meta.url));
const FAKE_CODEX = fileURLToPath(new URL("fixtures/fake-codex-app-server.mjs", import.meta.url));
const LOG = join(mkdtempSync(join(tmpdir(), "nyte-fake-codex-")), "codex.jsonl");

const fake = fakeClaude();
let uid = 501;
let rig: Rig;
let blocked: ReturnType<typeof watchBlocked>;
let claudeListed: ModelsProvider;
let codexListed: ModelsProvider;

interface Sent {
  readonly id?: number;
  readonly method?: string;
  readonly params?: Record<string, unknown>;
  readonly result?: Record<string, unknown>;
}

const tempFolder = (): string => realpathSync(mkdtempSync(join(tmpdir(), "nyte-harness-")));
const claudeModel = (id = "haiku") => ({ provider: "claude-code", id });
const codexModel = (id = "fake-mini") => ({ provider: "codex-cli", id });
const openChat = (
  model: { provider: string; id: string },
  extra: Omit<Params<"chats.create">, "id" | "model" | "folder"> = {},
  active = rig,
) => active.newChat({ model, folder: tempFolder(), ...extra });

const sent = (): Sent[] =>
  readFileSync(LOG, "utf8")
    .split("\n")
    .filter((line) => line !== "")
    .map((line): Sent => JSON.parse(line));

const calls = (method: string): Sent[] => sent().filter((message) => message.method === method);

function watchBlocked(active: Rig) {
  const records: ActivityRecord[] = [];
  const watching = new AbortController();
  const seen = new Set<string>();
  let waiting: ((record: ActivityRecord) => void)[] = [];

  void (async () => {
    try {
      for await (const { records: listed } of active.server.watch(
        "activity.watch",
        {},
        { signal: AbortSignal.any([watching.signal, active.signal]) },
      )) {
        for (const record of listed) {
          if (record.state !== "blocked" || seen.has(record.id)) continue;
          seen.add(record.id);
          records.push(record);
          for (const wake of waiting) wake(record);
          waiting = [];
        }
      }
    } catch {}
  })();

  return {
    records,
    next: () => new Promise<ActivityRecord>((resolve) => waiting.push(resolve)),
    stop: () => watching.abort(),
  };
}

async function waitRun(events: Events, withTool = false): Promise<IdRun> {
  for (;;) {
    const event = await events.next();
    const run = event.runs?.at(-1);

    if (
      run?.status === "running" &&
      (!withTool || event.live?.items.some((item) => item.kind === "tool") === true)
    ) {
      return run.id;
    }
  }
}

async function toolResults(chat: IdChat): Promise<ChatsMessage[]> {
  const { turns } = await rig.server.call("chats.read", { chat });
  const ids: IdEntry[] = [];

  for (const turn of turns ?? []) {
    const { steps } = await rig.server.call("work.list", { chat, turn: turn.id });

    for (const step of steps ?? []) if (step.result !== undefined) ids.push(step.result);
  }

  const messages = await Promise.all(
    ids.map(
      async (entry) => (await rig.server.call("entries.read", { chat, entry })).entry.message,
    ),
  );

  return messages.filter((message) => message.role === "tool");
}

async function liveToolText(events: Events, includes: string): Promise<string> {
  const texts = new Map<string, string>();

  for (;;) {
    const event = await events.next();

    for (const item of event.live?.items ?? []) {
      if (item.kind !== "tool") continue;
      const text = (texts.get(item.id) ?? "").slice(0, item.offset ?? 0) + item.text;

      texts.set(item.id, text);
      if (text.includes(includes)) return text;
    }
  }
}

async function editLast(chat: IdChat, events: Events, text: string) {
  const turn = (await rig.server.call("chats.read", { chat })).turns?.at(-1);

  if (turn === undefined) throw new Error(`${chat} has no turns.`);
  await rig.server.call("chats.edit", {
    chat,
    id: `entry_${crypto.randomUUID()}`,
    entry: turn.id,
    text,
  });

  return settle(rig.server, chat, events);
}

beforeAll(async () => {
  writeFileSync(LOG, "");
  rig = await startRig(() => [
    harnessEngine({
      env: { ...process.env, FAKE_CODEX_LOG: LOG },
      harnesses: [
        claudeCode({ executable: FAKE_CLAUDE, query: fake.query, uid: () => uid }),
        codex({ executable: FAKE_CODEX }),
      ],
      log: () => undefined,
    }),
  ]);
  blocked = watchBlocked(rig);

  const providers = await rig.published((published) =>
    ["claude-code", "codex-cli"].every((id) => published.some((provider) => provider.id === id)),
  );
  const foundClaude = providers.find((provider) => provider.id === "claude-code");
  const foundCodex = providers.find((provider) => provider.id === "codex-cli");

  if (foundClaude === undefined || foundCodex === undefined) {
    throw new Error("Harnesses weren't published.");
  }
  claudeListed = foundClaude;
  codexListed = foundCodex;
}, SERVER_START_MS);

afterAll(async () => {
  blocked.stop();
  await rig.stop();
});

test("installed, signed-in harnesses list their models, while signed-out or missing ones stay unlisted", async () => {
  expect(claudeListed).toMatchObject({
    kind: "harness",
    name: "Claude Code",
    configured: true,
    sign_in: [],
    accounts: [],
  });
  expect(claudeListed.models.map((model) => model.id)).toEqual(
    FAKE_CLAUDE_MODELS.map((model) => model.value),
  );
  expect(claudeListed.models[0]).toMatchObject({
    name: "Haiku 5.5",
    thinking: ["low", "medium", "high"],
    default_thinking: "high",
    images: true,
    steer: true,
  });
  expect(fake.sessions[0]?.options).toMatchObject({
    persistSession: false,
    allowedTools: [],
    mcpServers: {},
    settings: { disableAllHooks: true, disableClaudeAiConnectors: true },
    env: expect.objectContaining({
      ENABLE_CLAUDEAI_MCP_SERVERS: "false",
      CLAUDE_CODE_AUTO_CONNECT_IDE: "0",
      CLAUDE_CODE_IDE_SKIP_AUTO_INSTALL: "1",
    }),
  });
  expect(fake.sessions[0]?.options.env).not.toHaveProperty("FORCE_CODE_TERMINAL");
  expect(codexListed).toMatchObject({
    kind: "harness",
    name: "Codex",
    configured: true,
    sign_in: [],
    accounts: [],
    models: [
      {
        id: "fake-mini",
        name: "Fake Mini",
        context_window: 0,
        max_tokens: 0,
        images: true,
        thinking: ["low", "medium", "high"],
        default_thinking: "low",
        steer: true,
      },
      {
        id: "fake-max",
        name: "Fake Max",
        context_window: 0,
        max_tokens: 0,
        thinking: ["low", "xhigh"],
        default_thinking: "xhigh",
        steer: true,
      },
    ],
  });

  const lines: string[] = [];
  const signedOut = harnessEngine({
    env: { ...process.env, FAKE_CLAUDE_SIGNED_OUT: "1", FAKE_CODEX_SIGNED_OUT: "1" },
    harnesses: [
      claudeCode({ executable: FAKE_CLAUDE, query: fake.query, uid: () => 501 }),
      codex({ executable: FAKE_CODEX }),
    ],
    log: (line) => lines.push(line),
  });
  const missing = harnessEngine({
    harnesses: [
      claudeCode({ executable: "/nonexistent/claude", query: fake.query }),
      codex({ executable: "/nonexistent/codex" }),
    ],
    log: (line) => lines.push(line),
  });

  await signedOut.refresh(AbortSignal.timeout(10_000));
  await missing.refresh(AbortSignal.timeout(10_000));
  expect(signedOut.list().providers).toEqual([]);
  expect(missing.list().providers).toEqual([]);
  expect(lines).toEqual(
    expect.arrayContaining([
      expect.stringContaining(
        "Claude Code isn't signed in. Run `claude` in a terminal and sign in",
      ),
      expect.stringContaining("Codex isn't signed in. Run `codex login`"),
      expect.stringContaining("Claude Code isn't installed."),
      expect.stringContaining("Codex isn't installed."),
    ]),
  );

  const customProvider = harnessEngine({
    env: { ...process.env, FAKE_CODEX_NO_AUTH_REQUIRED: "1" },
    harnesses: [codex({ executable: FAKE_CODEX })],
    log: () => undefined,
  });

  await customProvider.refresh(AbortSignal.timeout(10_000));
  expect(customProvider.list().providers).toMatchObject([
    { id: "codex-cli", configured: true, models: [{ id: "fake-mini" }, { id: "fake-max" }] },
  ]);

  const sanitized = fakeClaude();
  const dirtyClaude = claudeCode({
    executable: FAKE_CLAUDE,
    query: sanitized.query,
    uid: () => 501,
  });
  const dirtyEnv: NodeJS.ProcessEnv = {
    ...process.env,
    CLAUDECODE: "1",
    CLAUDE_CODE_SESSION_ID: "parent-session",
    CLAUDE_EFFORT: "max",
    ELECTRON_RUN_AS_NODE: "1",
  };
  const detected = await dirtyClaude.detect({ env: dirtyEnv, signal: AbortSignal.timeout(10_000) });

  expect("models" in detected).toBe(true);
  const detectEnv = sanitized.sessions.at(-1)?.options.env;

  expect(detectEnv).not.toHaveProperty("CLAUDECODE");
  expect(detectEnv).not.toHaveProperty("CLAUDE_CODE_SESSION_ID");
  expect(detectEnv).not.toHaveProperty("CLAUDE_EFFORT");
  expect(detectEnv).not.toHaveProperty("ELECTRON_RUN_AS_NODE");

  const openedSession = await dirtyClaude.open({
    cwd: tempFolder(),
    env: dirtyEnv,
    model: "haiku",
    log: () => undefined,
  });
  const sessionEnv = sanitized.sessions.at(-1)?.options.env;

  await openedSession.close();
  expect(sessionEnv).not.toHaveProperty("CLAUDECODE");
  expect(sessionEnv).not.toHaveProperty("CLAUDE_CODE_SESSION_ID");
  expect(sessionEnv).not.toHaveProperty("CLAUDE_EFFORT");
  expect(sessionEnv).not.toHaveProperty("ELECTRON_RUN_AS_NODE");
});

test("Claude Code runs turns in full access for every listed model with thinking, tools, usage and no approvals", async () => {
  const beforeBlocked = blocked.records.length;

  for (const model of claudeListed.models) {
    const folder = tempFolder();
    const { chat, events } = await rig.newChat({
      model: claudeModel(model.id),
      folder,
      ...(model.id === "opus" ? { thinking: "max" as const } : {}),
    });
    const { landed, run } = await rig.ask(chat, events, `hello ${model.id}`);

    expect(run.status).toBe("completed");
    expect(landed).toEqual([
      `user: hello ${model.id}`,
      'assistant: (thinking Let me run it.) Running it. Bash {"command":"echo hi"}',
      "tool ok: hi",
      `assistant: Answered: hello ${model.id}`,
    ]);
    expect(run.usage).toMatchObject({ input: 10, output: 5, cache_read: 2, cache_write: 1 });

    if (model.id === "opus") {
      const options = fake.sessions.at(-1)?.options;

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
    }
  }

  expect(blocked.records.slice(beforeBlocked)).toEqual([]);
});

test("Codex runs turns in full access for every listed model and auto-accepts approvals", async () => {
  const beforeBlocked = blocked.records.length;

  for (const offered of codexListed.models) {
    const folder = tempFolder();
    const { chat, events } = await rig.newChat({
      model: codexModel(offered.id),
      folder,
      ...(offered.id === "fake-mini" ? { thinking: "high" as const } : {}),
    });

    writeFileSync(LOG, "");
    const { landed, run } = await rig.ask(chat, events, `hello ${offered.id}`);

    expect(run.status).toBe("completed");
    expect(landed).toEqual([
      `user: hello ${offered.id}`,
      `assistant: (thinking Let me run it.) Running it. shell ${JSON.stringify({ command: "/bin/zsh -lc 'echo hi'", cwd: folder })}`,
      "tool ok: hi\n",
      `assistant: Answered: hello ${offered.id}`,
    ]);
    expect(run.usage).toMatchObject({ input: 15, output: 10, cache_read: 5, cache_write: 1 });

    if (offered.id === "fake-mini") {
      expect(calls("initialize")[0]?.params).toMatchObject({
        capabilities: { experimentalApi: true },
      });
      expect(calls("thread/start").at(-1)?.params).toMatchObject({
        cwd: folder,
        model: "fake-mini",
        sandbox: "danger-full-access",
        approvalPolicy: FULL_ACCESS_APPROVALS,
        approvalsReviewer: "user",
        config: {
          mcp_servers: {
            nyte: {
              url: expect.stringMatching(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/u),
              http_headers: { Authorization: expect.stringMatching(/^Bearer [0-9a-f]{48}$/u) },
            },
          },
        },
      });
      expect(calls("turn/start").at(-1)?.params).toMatchObject({
        model: "fake-mini",
        effort: "high",
        summary: "auto",
        cwd: folder,
        approvalPolicy: FULL_ACCESS_APPROVALS,
        approvalsReviewer: "user",
        sandboxPolicy: { type: "dangerFullAccess" },
      });
      expect(
        sent()
          .filter((message) => message.method === undefined)
          .map((message) => message.result),
      ).toEqual([{ decision: "accept" }, { action: "accept", content: {}, _meta: null }]);
    }
  }

  expect(blocked.records.slice(beforeBlocked)).toEqual([]);
});

test("a chat that may use only some tools is refused", async () => {
  const { chat, events } = await openChat(claudeModel(), { tools: ["read"] });
  const before = fake.sessions.length;
  const { run } = await rig.ask(chat, events, "hello");

  expect(run).toMatchObject({
    status: "failed",
    error: expect.stringContaining("Claude Code runs its own tools, which Nyte can't hold back"),
  });
  expect(fake.sessions.length).toBe(before);
});

test("warm sessions are reused across turns, and an edited history starts a fresh session with replay", async () => {
  const claudeChat = await openChat(claudeModel());

  await rig.ask(claudeChat.chat, claudeChat.events, "first");
  const session = fake.sessions.at(-1);

  await rig.ask(claudeChat.chat, claudeChat.events, "second");
  expect(fake.sessions.at(-1)).toBe(session);
  expect(session?.prompts).toEqual(["first", "second"]);

  const { landed } = await editLast(claudeChat.chat, claudeChat.events, "second again");
  const fresh = fake.sessions.at(-1);

  expect(fresh).not.toBe(session);
  expect(session?.closed).toBe(true);
  expect(fresh?.options.resume).toBeUndefined();
  expect(fresh?.prompts).toHaveLength(1);
  expect(fresh?.prompts[0]).toMatch(
    /^This conversation started in another session[\s\S]*User: first[\s\S]*Assistant: Answered: first[\s\S]*second again$/u,
  );
  expect(landed.at(-1)).toBe("assistant: Answered: second again");

  const codexChat = await openChat(codexModel());

  writeFileSync(LOG, "");
  await rig.ask(codexChat.chat, codexChat.events, "first");
  await rig.ask(codexChat.chat, codexChat.events, "second");
  const [one, two] = calls("turn/start").map((call) => call.params);

  expect(calls("thread/start")).toHaveLength(1);
  expect(two?.["threadId"]).toBe(one?.["threadId"]);
  expect(two?.["input"]).toEqual([{ type: "text", text: "second", text_elements: [] }]);
});

test("mid-turn messages are steered into Claude Code and Codex", async () => {
  const claudeChat = await openChat(claudeModel());
  const waiting = fake.waiting();

  await sendTo(rig.server, claudeChat.chat, "hold on");
  const session = await waiting;

  await sendTo(rig.server, claudeChat.chat, "and also this");
  await session.took(2);
  expect(session.prompts).toEqual(["hold on", "and also this"]);
  fake.release();

  const claudeResult = await settle(rig.server, claudeChat.chat, claudeChat.events);

  expect(claudeResult.run.status).toBe("completed");
  expect(claudeResult.landed).toEqual([
    "user: hold on",
    "user: and also this",
    'assistant: Bash {"command":"hold"}',
    "tool ok: held",
    'assistant: Held. (thinking Let me run it.) Running it. Bash {"command":"echo hi"}',
    "tool ok: hi",
    "assistant: Answered: and also this",
  ]);

  const codexChat = await openChat(codexModel());

  writeFileSync(LOG, "");
  await sendTo(rig.server, codexChat.chat, "hold on");
  await waitRun(codexChat.events, true);
  await sendTo(rig.server, codexChat.chat, "and also this");

  const codexResult = await settle(rig.server, codexChat.chat, codexChat.events);

  expect(codexResult.run.status).toBe("completed");
  expect(calls("turn/steer").map((call) => call.params?.["input"])).toEqual([
    [{ type: "text", text: "and also this", text_elements: [] }],
  ]);
  expect(codexResult.landed.at(-1)).toBe("assistant: Answered: and also this");
  expect(calls("turn/start")).toHaveLength(1);
});

test("Stop interrupts Claude Code and Codex, and the next turn starts a fresh session", async () => {
  const claudeChat = await openChat(claudeModel());
  const waiting = fake.waiting();

  await sendTo(rig.server, claudeChat.chat, "sleep a while");
  const claudeRun = await waitRun(claudeChat.events);
  const session = await waiting;

  await rig.server.call("runs.stop", { chat: claudeChat.chat, run: claudeRun });
  expect(
    (await rig.server.call("chats.read", { chat: claudeChat.chat })).runs?.at(-1)?.status,
  ).toBe("stopped");
  expect(session.interrupts).toBe(1);
  await session.closing;
  await settle(rig.server, claudeChat.chat, claudeChat.events);

  const claudeAfter = await rig.ask(claudeChat.chat, claudeChat.events, "again");
  const fresh = fake.sessions.at(-1);

  expect(claudeAfter.run.status).toBe("completed");
  expect(fresh).not.toBe(session);
  expect(fresh?.options.resume).toBeUndefined();
  expect(fresh?.prompts[0]).toMatch(/User: sleep a while[\s\S]*again$/u);

  const codexChat = await openChat(codexModel());

  writeFileSync(LOG, "");
  await sendTo(rig.server, codexChat.chat, "sleep a while");
  const codexRun = await waitRun(codexChat.events, true);

  await rig.server.call("runs.stop", { chat: codexChat.chat, run: codexRun });
  expect((await rig.server.call("chats.read", { chat: codexChat.chat })).runs?.at(-1)?.status).toBe(
    "stopped",
  );
  expect(calls("turn/interrupt")).toHaveLength(1);
  await settle(rig.server, codexChat.chat, codexChat.events);

  const codexAfter = await rig.ask(codexChat.chat, codexChat.events, "again");

  expect(codexAfter.run.status).toBe("completed");
  expect(calls("thread/start")).toHaveLength(2);
  expect(calls("thread/resume")).toEqual([]);
});

test("compaction runs an ephemeral summary session and starts the next turn from it", async () => {
  const { chat, events } = await openChat(claudeModel());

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
    /^Summarize the conversation below[\s\S]*What the summary must keep in mind:\nKeep the numbers\.[\s\S]*User: first/u,
  );
  expect(entry).toMatchObject({ id, message: { role: "compaction" } });
  expect(JSON.stringify(entry.message)).toContain("Answered: Assistant: Answered: first");
  expect(JSON.stringify(entry.message)).not.toContain("echo hi");
  await session?.closing;

  await settle(rig.server, chat, events);
  const after = await rig.ask(chat, events, "after");
  const fresh = fake.sessions.at(-1);

  expect(after.run.status).toBe("completed");
  expect(fresh).not.toBe(summarizer);
  expect(fresh?.options.resume).toBeUndefined();
  expect(fresh?.prompts[0]).toMatch(/Summary of what came before: [\s\S]*after$/u);
});

test("provider errors map to failure classes for Claude Code and Codex", async () => {
  const claudeChat = await openChat(claudeModel());
  const codexChat = await openChat(codexModel());

  expect((await rig.ask(claudeChat.chat, claudeChat.events, "fail please")).run).toMatchObject({
    status: "failed",
    error: "Claude Code ended the turn with an error: API Error: 529 Overloaded",
    failure: "overloaded",
  });
  expect((await rig.ask(codexChat.chat, codexChat.events, "fail")).run).toMatchObject({
    status: "failed",
    error: "Codex ended the turn with an error: You've hit your usage limit.",
    failure: "quota",
  });
});

test("run as root, Claude Code isn't started and reports a problem", async () => {
  const { chat, events } = await openChat(claudeModel());
  const before = fake.sessions.length;

  uid = 0;

  try {
    expect((await rig.ask(chat, events, "hello")).run).toMatchObject({
      status: "failed",
      error: ROOT_REFUSAL,
      failure: "runner",
    });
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

test("a question Codex asks reaches the owner and the answer goes back", async () => {
  const { chat, events } = await openChat(codexModel());
  const shown = blocked.next();

  await sendTo(rig.server, chat, "ask me");
  const question = await shown;

  expect(question).toMatchObject({ kind: "question", msg: "Red or blue?", chat });
  await rig.server.call("activity.act", { id: question.id, action: "option_1" });

  const { landed, run } = await settle(rig.server, chat, events);

  expect(run.status).toBe("completed");
  expect(landed.at(-1)).toBe("assistant: You chose Blue");
});

test("a chat that changes its agent never resumes another agent's session", async () => {
  const { chat, events } = await openChat(claudeModel());

  await rig.ask(chat, events, "first");
  const claudeSession = fake.sessions.at(-1);

  writeFileSync(LOG, "");
  await rig.server.call("chats.update", { chat, model: codexModel() });
  await rig.ask(chat, events, "second");

  expect(calls("thread/resume")).toEqual([]);
  expect(JSON.stringify(calls("turn/start").at(-1)?.params?.["input"])).toMatch(
    /This conversation started in another session.*User: first.*second/u,
  );

  await rig.server.call("chats.update", { chat, model: claudeModel() });
  await rig.ask(chat, events, "third");
  const back = fake.sessions.at(-1);

  expect(back).not.toBe(claudeSession);
  expect(back?.options.resume).toBeUndefined();
  expect(back?.prompts[0]).toMatch(
    /User: first[\s\S]*User: second[\s\S]*Assistant: Answered: second[\s\S]*third$/u,
  );
});

test(
  "sessions closed while idle are resumed from their checkpoints for both harnesses",
  async () => {
    const idle = await startRig(() => [
      harnessEngine({
        env: { ...process.env, FAKE_CODEX_LOG: LOG },
        harnesses: [
          claudeCode({ executable: FAKE_CLAUDE, query: fake.query, uid: () => 501 }),
          codex({ executable: FAKE_CODEX }),
        ],
        idleMs: 0,
        log: () => undefined,
      }),
    ]);

    try {
      await idle.published((published) =>
        ["claude-code", "codex-cli"].every((id) =>
          published.some((provider) => provider.id === id),
        ),
      );

      const claudeChat = await openChat(claudeModel(), {}, idle);

      await idle.ask(claudeChat.chat, claudeChat.events, "first");
      const first = fake.sessions.at(-1);

      await first?.closing;
      await idle.ask(claudeChat.chat, claudeChat.events, "second");
      const resumed = fake.sessions.at(-1);

      expect(resumed).not.toBe(first);
      expect(resumed?.options.resume).toBe(first?.id);
      expect(resumed?.prompts).toEqual(["second"]);

      const codexChat = await openChat(codexModel(), {}, idle);

      writeFileSync(LOG, "");
      await idle.ask(codexChat.chat, codexChat.events, "first");
      const thread = calls("turn/start")[0]?.params?.["threadId"];

      await idle.ask(codexChat.chat, codexChat.events, "second");
      expect(calls("thread/resume").map((call) => call.params)).toEqual([
        expect.objectContaining({
          threadId: thread,
          sandbox: "danger-full-access",
          approvalPolicy: FULL_ACCESS_APPROVALS,
        }),
      ]);
      expect(calls("turn/start").at(-1)?.params?.["input"]).toEqual([
        { type: "text", text: "second", text_elements: [] },
      ]);
    } finally {
      await idle.stop();
    }
  },
  SERVER_START_MS,
);

test("Nyte's own tools land under their bare names", async () => {
  const { chat, events } = await openChat(claudeModel());
  const { landed, run } = await rig.ask(chat, events, "nyte tool");

  expect(run.status).toBe("completed");
  expect(landed).toEqual([
    "user: nyte tool",
    "assistant: thread_list {}",
    "tool ok: no threads",
    "assistant: Listed.",
  ]);
});

test("Claude Code's Edit and Write results record the files they changed", async () => {
  const folder = tempFolder();
  const notes = join(folder, "notes.txt");

  writeFileSync(notes, "alpha\nbeta $& gamma\n");
  const { chat, events } = await rig.newChat({ model: claudeModel(), folder });
  const { landed, run } = await rig.ask(chat, events, "edit notes");

  expect(run.status).toBe("completed");
  expect(readFileSync(notes, "utf8")).toBe("alpha\nBETA $1 $&\n");
  expect(landed.at(-1)).toBe("assistant: Edited.");
  expect((await toolResults(chat)).map((message) => message.edits)).toEqual([
    [expect.objectContaining({ path: notes, status: "modified", added: 1, removed: 1 })],
    [
      expect.objectContaining({
        path: join(folder, "created.txt"),
        status: "added",
        added: 1,
        removed: 0,
      }),
    ],
    undefined,
  ]);
});

test("a Claude Code subagent's calls stream as readable lines on its Task", async () => {
  const folder = tempFolder();
  const { chat, events } = await rig.newChat({ model: claudeModel(), folder });
  const waiting = fake.waiting();

  await sendTo(rig.server, chat, "subagent");
  await waiting;
  expect(await liveToolText(events, "Read src/app.ts\nRan pnpm test\nSearched useState\n")).toBe(
    "Read src/app.ts\nRan pnpm test\nSearched useState\n",
  );
  fake.release();

  const { landed, run } = await settle(rig.server, chat, events);

  expect(run.status).toBe("completed");
  expect(landed).toEqual([
    "user: subagent",
    'assistant: Task {"description":"Look around","prompt":"Read the app"}',
    "tool ok: Looked around.",
  ]);
});

test("Codex command actions, file changes and plan updates land with what the chat needs", async () => {
  const folder = tempFolder();

  writeFileSync(join(folder, "edit.txt"), "one\ntwo\n");
  writeFileSync(join(folder, "gone.txt"), "bye\n");
  writeFileSync(join(folder, "old-name.txt"), "moved\n");
  const { chat, events } = await rig.newChat({ model: codexModel(), folder });

  const inspected = await rig.ask(chat, events, "inspect");

  expect(inspected.landed).toEqual([
    "user: inspect",
    `assistant: shell ${JSON.stringify({
      command: "/bin/zsh -lc 'cat a.txt && rg foo src'",
      cwd: folder,
      actions: [
        { type: "read", command: "cat a.txt", name: "a.txt", path: "a.txt" },
        { type: "search", command: "rg foo src", query: "foo", path: "src" },
      ],
    })}`,
    "tool ok: a\n",
    "assistant: Inspected.",
  ]);

  const patched = await rig.ask(chat, events, "patch");

  expect(patched.run.status).toBe("completed");
  expect((await toolResults(chat)).at(-1)).toMatchObject({
    name: "apply_patch",
    outcome: "ok",
    edits: [
      { path: join(folder, "edit.txt"), status: "modified", added: 1, removed: 1 },
      { path: join(folder, "added.txt"), status: "added", added: 1, removed: 0 },
      { path: join(folder, "gone.txt"), status: "deleted", added: 0, removed: 1 },
      { path: join(folder, "old-name.txt"), status: "deleted", added: 0, removed: 1 },
      { path: join(folder, "new-name.txt"), status: "added", added: 1, removed: 0 },
    ],
  });

  const planned = await rig.ask(chat, events, "plan");

  expect(planned.landed).toEqual([
    "user: plan",
    `assistant: update_plan ${JSON.stringify({
      plan: [
        { step: "Read the code", status: "completed" },
        { step: "Fix the bug", status: "inProgress" },
      ],
      explanation: "Two steps.",
    })}`,
    "tool ok: Plan updated",
    `assistant: update_plan ${JSON.stringify({
      plan: [
        { step: "Read the code", status: "completed" },
        { step: "Fix the bug", status: "completed" },
      ],
      explanation: null,
    })}`,
    "tool ok: Plan updated",
    "assistant: Planned.",
  ]);
});

test("a subagent's inner calls read as short lines", () => {
  const cwd = "/work/app";

  expect(describeInnerCall("Read", { file_path: "/work/app/src/app.ts" }, cwd)).toBe(
    "Read src/app.ts",
  );
  expect(describeInnerCall("Bash", { command: "cd x\npnpm test" }, cwd)).toBe("Ran cd x");
  expect(describeInnerCall("Grep", { pattern: "useState", path: "/work/app/src" }, cwd)).toBe(
    "Searched useState",
  );
  expect(describeInnerCall("mcp__nyte__delegate", { prompt: "Fix it" }, cwd)).toBe(
    "delegate Fix it",
  );
  expect(describeInnerCall("mcp__other__tool", { limit: 3 }, cwd)).toBe("mcp__other__tool");
});

test("Claude Code edit records hold the whole file before and after", () => {
  const folder = tempFolder();
  const file = join(folder, "a.txt");
  const edit = (output: Record<string, unknown>) => readToolEdits(output, folder);
  const original = "a b $& b $&\n";

  expect(
    edit({ filePath: file, oldString: "b $&", newString: "$1 $'", originalFile: original }),
  ).toEqual([{ path: file, old_text: original, new_text: "a $1 $' b $&\n" }]);
  expect(
    edit({
      filePath: file,
      oldString: "b $&",
      newString: "$$",
      originalFile: original,
      replaceAll: true,
    }),
  ).toEqual([{ path: file, old_text: original, new_text: "a $$ $$\n" }]);

  writeFileSync(file, "from disk\n");
  expect(
    edit({ filePath: "a.txt", oldString: "gone", newString: "x", originalFile: "before\n" }),
  ).toEqual([{ path: file, old_text: "before\n", new_text: "from disk\n" }]);
  expect(
    edit({ filePath: file, oldString: "a", newString: "b", originalFile: "a", staged: true }),
  ).toEqual([]);
  expect(edit({ type: "create", filePath: file, content: "new\n", originalFile: null })).toEqual([
    { path: file, new_text: "new\n" },
  ]);
  expect(edit({ type: "text", file: { filePath: file, content: "read" } })).toEqual([]);
});
