import { appendFileSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import type {
  ActivityRecord,
  ChatsRow,
  IdChat,
  ModelsProvider,
  Params,
  StoreModel,
} from "@nyte-ai/sdk/server";
import { claudeCode, ROOT_REFUSAL } from "../src/harness/claude-code.ts";
import { codex, FULL_ACCESS_APPROVALS } from "../src/harness/codex.ts";
import { harnessEngine } from "../src/harness/engine.ts";
import {
  claudeModel,
  codexModel,
  FAKE_CLAUDE,
  FAKE_CODEX,
  readLog,
  tempFolder,
  toolResults,
  watchBlocked,
} from "./agents.ts";
import { sendTo, settle, transcript } from "./chats.ts";
import { FAKE_CLAUDE_MODELS, fakeClaude } from "./fixtures/fake-claude-query.ts";
import { SERVER_START_MS, startRig } from "./rig.ts";
import type { Rig } from "./rig.ts";

const CODEX_LOG = join(mkdtempSync(join(tmpdir(), "nyte-fake-codex-")), "codex.jsonl");

const fake = fakeClaude();
let uid = 501;
let rig: Rig;
let blocked: ReturnType<typeof watchBlocked>;
let claudeListed: ModelsProvider;
let codexListed: ModelsProvider;

const HOOK_BASE = { session_id: "session", transcript_path: "", cwd: "" };

const openChat = (
  model: StoreModel,
  extra: Omit<Params<"chats.create">, "id" | "model" | "folder"> = {},
  active = rig,
) => active.newChat({ model, folder: tempFolder(), ...extra });

const codexCalls = (method: string) =>
  readLog(CODEX_LOG).filter((message) => message.method === method);

beforeAll(async () => {
  writeFileSync(CODEX_LOG, "");
  rig = await startRig((link) => [
    harnessEngine({
      link,
      env: { ...process.env, FAKE_CODEX_LOG: CODEX_LOG },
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
        images: true,
        thinking: ["low", "medium", "high"],
        default_thinking: "low",
        steer: true,
      },
      {
        id: "fake-max",
        name: "Fake Max",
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
  const detected = await dirtyClaude.detect({
    env: dirtyEnv,
    signal: AbortSignal.timeout(10_000),
    log: () => undefined,
  });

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
      'assistant: (thinking Let me run it.) Running it. shell {"command":"echo hi"}',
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
        timeout: 86_400_000,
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

    writeFileSync(CODEX_LOG, "");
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
      expect(codexCalls("initialize")[0]?.params).toMatchObject({
        capabilities: { experimentalApi: true },
      });
      expect(codexCalls("thread/start").at(-1)?.params).toMatchObject({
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
      expect(codexCalls("turn/start").at(-1)?.params).toMatchObject({
        model: "fake-mini",
        effort: "high",
        summary: "auto",
        cwd: folder,
        approvalPolicy: FULL_ACCESS_APPROVALS,
        approvalsReviewer: "user",
        sandboxPolicy: { type: "dangerFullAccess" },
      });
      expect(
        readLog(CODEX_LOG)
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

test(
  "sessions closed while idle are resumed from their checkpoints for both harnesses",
  async () => {
    const idle = await startRig(() => [
      harnessEngine({
        env: { ...process.env, FAKE_CODEX_LOG: CODEX_LOG },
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

      writeFileSync(CODEX_LOG, "");
      await idle.ask(codexChat.chat, codexChat.events, "first");
      const thread = codexCalls("turn/start")[0]?.params?.["threadId"];

      await idle.ask(codexChat.chat, codexChat.events, "second");
      expect(codexCalls("thread/resume").map((call) => call.params)).toEqual([
        expect.objectContaining({
          threadId: thread,
          sandbox: "danger-full-access",
          approvalPolicy: FULL_ACCESS_APPROVALS,
        }),
      ]);
      expect(codexCalls("turn/start").at(-1)?.params?.["input"]).toEqual([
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
  expect((await toolResults(rig, chat)).map((message) => message.edits)).toEqual([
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

async function readChild(chat: IdChat, title: string): Promise<ChatsRow> {
  let found: ChatsRow | undefined;

  await expect
    .poll(async () => {
      const { chats } = await rig.server.call("chats.list", { parent: chat });

      found = chats.find((row) => row.title === title);

      return found?.title;
    })
    .toBe(title);
  if (found === undefined) throw new Error(`${title} has no chat.`);

  return found;
}

const readStatus = async (chat: IdChat, title: string): Promise<string> =>
  (await readChild(chat, title)).status ?? "completed";

test("a subagent Claude Code waits on works in a chat of its own, which its call links to", async () => {
  const folder = tempFolder();
  const { chat, events } = await rig.newChat({ model: claudeModel(), folder });
  const waiting = fake.waiting();

  await sendTo(rig.server, chat, "subagent");
  await waiting;
  const child = await readChild(chat, "Look around");

  await expect
    .poll(async () => transcript(rig.server, child.id))
    .toEqual([
      "user: Read the app",
      `assistant: read ${JSON.stringify({ path: join(folder, "src", "app.ts") })}`,
      "tool ok: the app",
    ]);
  expect(await readStatus(chat, "Look around")).toBe("running");
  fake.release();

  const { landed, run } = await settle(rig.server, chat, events);

  expect(run.status).toBe("completed");
  expect(landed).toEqual([
    "user: subagent",
    'assistant: delegate {"title":"Look around","task":"Read the app"}',
    "tool ok: Looked around.",
  ]);
  expect((await toolResults(rig, chat)).at(-1)?.child).toBe(child.id);
  await expect.poll(() => readStatus(chat, "Look around")).toBe("completed");
  expect((await transcript(rig.server, child.id)).at(-1)).toBe("assistant: Looked around.");
});

test("a shell command shows as Claude writes it, and the files it changed land on its result", async () => {
  const folder = tempFolder();
  const notes = join(folder, "notes.txt");

  writeFileSync(notes, "alpha\nbeta\ngamma\n");
  const { chat, events } = await rig.newChat({ model: claudeModel(), folder });
  const waiting = fake.waiting();

  await sendTo(rig.server, chat, "shell edit");
  await waiting;
  for (;;) {
    const { live } = await events.next();
    const input = live?.items.find((item) => item.kind === "tool")?.input;

    if (input !== undefined) {
      expect(input).toEqual({ command: "python3 fix.py" });
      break;
    }
  }
  fake.release();
  await settle(rig.server, chat, events);

  expect((await toolResults(rig, chat)).map((message) => message.edits)).toEqual([
    [expect.objectContaining({ path: notes, status: "modified", added: 1, removed: 1 })],
  ]);
});

async function backgroundRows(
  chat: IdChat,
  ready: (rows: readonly ActivityRecord[]) => boolean,
): Promise<readonly ActivityRecord[]> {
  for await (const { records } of rig.server.watch(
    "activity.watch",
    {},
    { signal: AbortSignal.any([rig.signal, AbortSignal.timeout(10_000)]) },
  )) {
    const rows = records
      .filter((row) => row.chat === chat)
      .toSorted((left, right) => (left.title ?? "").localeCompare(right.title ?? ""));

    if (ready(rows)) return rows;
  }

  throw new Error("activity.watch ended before the rows were shown.");
}

test("Claude's own subagents work on in their chats after the reply, and their reports start a run", async () => {
  const folder = tempFolder();
  const notes = join(folder, "notes.txt");

  writeFileSync(notes, "alpha\nbeta\n");
  const { chat, events } = await rig.newChat({ model: claudeModel(), folder });
  const asked = await rig.ask(chat, events, "run agents");
  const session = fake.sessions.at(-1);

  if (session === undefined) throw new Error("Claude Code wasn't started.");
  expect(asked.run.status).toBe("completed");
  expect(asked.landed.filter((line) => line.startsWith("tool"))).toEqual([
    "tool ok: Working in the background.",
    "tool ok: Working in the background.",
  ]);
  expect(asked.landed.at(-1)).toBe("assistant: Both are working.");

  const parser = await readChild(chat, "Parser");
  const wrapper = await readChild(chat, "Wrapper");

  expect([parser.status, wrapper.status]).toEqual(["running", "running"]);
  expect((await toolResults(rig, chat)).map((message) => message.child)).toEqual([
    parser.id,
    wrapper.id,
  ]);

  const { runs } = await rig.server.call("chats.read", { chat: wrapper.id });

  await rig.server.call("runs.stop", { chat: wrapper.id, run: runs[0]?.id ?? "run_" });
  await expect.poll(() => session.stoppedTasks).toEqual(["task_b"]);
  expect(await readStatus(chat, "Wrapper")).toBe("stopped");

  const inner = (type: string, content: Record<string, unknown>) => ({
    type,
    agent_id: "task_a",
    parent_tool_use_id: "a_call_of_another_process",
    message: { content: [content] },
  });
  const input = { command: "sed -i s/beta/BETA/ notes.txt" };

  session.sends(inner("assistant", { type: "tool_use", id: "inner", name: "Bash", input }));
  writeFileSync(notes, "alpha\nBETA\n");
  await session.hook({
    ...HOOK_BASE,
    hook_event_name: "PostToolUse",
    tool_input: input,
    agent_id: "task_a",
    tool_name: "Bash",
    tool_use_id: "inner",
    tool_response: {
      bashEditDiff: {
        files: [
          {
            filePath: notes,
            hunks: [{ newStart: 1, newLines: 2, lines: [" alpha", "-beta", "+BETA"] }],
          },
        ],
      },
    },
  });
  session.sends(
    inner("user", { type: "tool_result", tool_use_id: "inner", content: "" }),
    inner("assistant", { type: "text", text: "The parser is faster." }),
    {
      type: "system",
      subtype: "task_notification",
      task_id: "task_a",
      status: "completed",
      summary: "The parser is faster.",
    },
  );
  session.wakes("The parser is done.");
  const reported = await settle(rig.server, chat, events);
  const edited = [expect.objectContaining({ path: notes, added: 1, removed: 1 })];

  expect(reported.run.status).toBe("completed");
  expect(reported.landed.slice(asked.landed.length)).toEqual([
    'assistant: await {"title":"Parser"}',
    "tool ok: The parser is faster.",
    "assistant: The parser is done.",
  ]);
  expect((await toolResults(rig, chat)).at(-1)).toMatchObject({ child: parser.id, edits: edited });
  await expect.poll(() => readStatus(chat, "Parser")).toBe("completed");
  expect((await toolResults(rig, parser.id)).map((message) => message.edits)).toEqual([edited]);
  expect((await transcript(rig.server, parser.id)).at(-1)).toBe("assistant: The parser is faster.");

  session.sends({
    type: "system",
    subtype: "task_started",
    task_id: "task_a",
    task_type: "local_agent",
    tool_use_id: "call_that_resumed_it",
    description: "Parser",
    is_backgrounded: true,
  });
  await expect.poll(() => readStatus(chat, "Parser")).toBe("running");
  session.sends(inner("assistant", { type: "text", text: "And tidier." }), {
    type: "system",
    subtype: "task_notification",
    task_id: "task_a",
    status: "completed",
    summary: "And tidier.",
  });
  session.wakes("It is tidier too.");
  session.wakes("Nothing is left.");
  expect((await settle(rig.server, chat, events)).run.status).toBe("completed");
  expect((await settle(rig.server, chat, events)).landed.slice(-2)).toEqual([
    "assistant: It is tidier too.",
    "assistant: Nothing is left.",
  ]);
  await expect.poll(() => readStatus(chat, "Parser")).toBe("completed");
  expect((await transcript(rig.server, parser.id)).at(-1)).toBe("assistant: And tidier.");
  expect((await rig.server.call("chats.list", { parent: chat })).chats).toHaveLength(2);

  const { landed } = await rig.ask(chat, events, "and now?");

  expect(landed.at(-1)).toBe("assistant: Answered: and now?");
  expect(fake.sessions.at(-1)).toBe(session);
});

test("a command and a workflow Claude leaves working show until they end, each agent of the workflow in a chat", async () => {
  const folder = tempFolder();
  const { chat, events } = await rig.newChat({ model: claudeModel(), folder });
  const asked = await rig.ask(chat, events, "leave work");
  const session = fake.sessions.at(-1);
  const rows = (shown: readonly ActivityRecord[]) =>
    shown.map(({ app, title, state, msg }) => [app, title, state, msg]);

  if (session === undefined) throw new Error("Claude Code wasn't started.");
  expect(asked.landed).toContain('assistant: delegate {"title":"Check it all","background":true}');
  expect(rows(await backgroundRows(chat, (shown) => shown.length === 2))).toEqual([
    ["subagent", "Check it all", "working", undefined],
    ["job", "Dev server", "working", undefined],
  ]);

  const agent = (state: string) => ({
    type: "workflow_agent",
    index: 1,
    label: "one",
    phaseTitle: "Lint",
    agentId: "agent_one",
    promptPreview: "Run the linter",
    startedAt: 1,
    state,
  });
  const says = (...content: Record<string, unknown>[]): string =>
    `${JSON.stringify({ type: "assistant", message: { content } })}\n`;
  const log = join(folder, "agent-agent_one.jsonl");

  writeFileSync(
    log,
    says({ type: "tool_use", id: "lint", name: "Bash", input: { command: "lint" } }),
  );
  session.sends({
    type: "system",
    subtype: "task_progress",
    task_id: "task_flow",
    workflow_progress: [agent("start"), { ...agent("start"), index: 2, agentId: undefined }],
  });
  const one = await readChild(chat, "Lint: one");

  appendFileSync(
    log,
    `${JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "lint", content: "clean" }] } })}\n`,
  );
  appendFileSync(log, says({ type: "text", text: "All clean." }));
  await session.hook({
    ...HOOK_BASE,
    hook_event_name: "SubagentStop",
    stop_hook_active: false,
    agent_transcript_path: log,
    agent_type: "workflow-subagent",
    agent_id: "agent_one",
    last_assistant_message: "All clean.",
  });
  session.sends(
    {
      type: "system",
      subtype: "task_notification",
      task_id: "task_flow",
      status: "completed",
      summary: "Dynamic workflow completed",
      workflow_progress: [agent("done")],
    },
    {
      type: "system",
      subtype: "background_tasks_changed",
      tasks: [{ task_id: "task_cmd", task_type: "local_bash", description: "Dev server" }],
    },
  );
  session.wakes("The checks pass.");
  const reported = await settle(rig.server, chat, events);

  expect(reported.landed.slice(asked.landed.length)).toEqual([
    'assistant: await {"title":"Check it all"}',
    "tool ok: one: All clean.",
    "assistant: The checks pass.",
  ]);
  await expect.poll(() => readStatus(chat, "Lint: one")).toBe("completed");
  expect(await transcript(rig.server, one.id)).toEqual([
    "user: Run the linter",
    'assistant: shell {"command":"lint"}',
    "tool ok: clean",
    "assistant: All clean.",
  ]);
  const [flow, server] = await backgroundRows(chat, (shown) =>
    shown.some((row) => row.state === "done"),
  );

  expect(rows(flow === undefined ? [] : [flow])).toEqual([
    ["subagent", "Check it all", "done", "1 of 1 agent done"],
  ]);
  await rig.server.call("activity.act", { id: server?.id ?? "", action: "stop" });
  await expect.poll(() => session.stoppedTasks).toEqual(["task_cmd"]);
  session.sends(
    {
      type: "system",
      subtype: "task_notification",
      task_id: "task_cmd",
      status: "stopped",
      summary: "Stopped.",
    },
    { type: "system", subtype: "background_tasks_changed", tasks: [] },
  );
  await backgroundRows(chat, (shown) => shown.length === 1);
});

test("stopping Claude's reply leaves its background work going, and its report still starts a run", async () => {
  const { chat, events } = await openChat(claudeModel());
  const waiting = fake.waiting();

  await sendTo(rig.server, chat, "leave work then wait");
  const session = await waiting;

  await backgroundRows(chat, (shown) => shown.length === 2);
  const { runs } = await rig.server.call("chats.read", { chat });

  await rig.server.call("runs.stop", { chat, run: runs[0]?.id ?? "run_" });
  expect((await settle(rig.server, chat, events)).run.status).toBe("stopped");
  expect(session.interrupts).toBe(1);
  expect(session.closed).toBe(false);

  session.sends(
    {
      type: "system",
      subtype: "task_notification",
      task_id: "task_cmd",
      status: "completed",
      summary: "Exit code 0",
    },
    {
      type: "system",
      subtype: "background_tasks_changed",
      tasks: [{ task_id: "task_flow", task_type: "local_workflow", description: "Check it all" }],
    },
  );
  session.wakes("The command ended.");
  const reported = await settle(rig.server, chat, events);

  expect(reported.run.status).toBe("completed");
  expect(reported.landed.slice(-3)).toEqual([
    'assistant: job {"id":"Dev server"}',
    "tool ok: Exit code 0",
    "assistant: The command ended.",
  ]);
});

test("a turn Claude began by itself neither answers nor fails the message sent during it", async () => {
  const { chat, events } = await openChat(claudeModel());
  const waiting = fake.waiting();

  await sendTo(rig.server, chat, "hold on");
  const session = await waiting;

  session.wakes("An agent reported.", {
    subtype: "error_during_execution",
    is_error: true,
    result: "API Error: 529 Overloaded",
  });
  fake.release();
  const { landed, run } = await settle(rig.server, chat, events);

  expect(run.status).toBe("completed");
  expect(landed.at(-1)).toBe("assistant: Held.");
});

test("Codex command actions, file changes, plan updates and its own agents land with what the chat needs", async () => {
  const folder = tempFolder();

  writeFileSync(join(folder, "edit.txt"), "one\ntwo\n");
  writeFileSync(join(folder, "gone.txt"), "bye\n");
  writeFileSync(join(folder, "old-name.txt"), "moved\n");
  const { chat, events } = await rig.newChat({ model: codexModel(), folder });

  const inspected = await rig.ask(chat, events, "inspect");

  expect(inspected.landed).toEqual([
    "user: inspect",
    `assistant: read ${JSON.stringify({
      path: join(folder, "a.txt"),
      command: "/bin/zsh -lc 'sed -n 1,2p a.txt'",
      cwd: folder,
    })}`,
    "tool ok: a\n",
    `assistant: shell ${JSON.stringify({
      command: "/bin/zsh -lc 'cat a.txt && rg foo src'",
      cwd: folder,
    })}`,
    "tool ok: a\n",
    "assistant: Inspected.",
  ]);

  const patched = await rig.ask(chat, events, "patch");

  expect(patched.run.status).toBe("completed");
  expect((await toolResults(rig, chat)).at(-1)).toMatchObject({
    name: "edit",
    outcome: "ok",
    edits: [
      { path: join(folder, "edit.txt"), status: "modified", added: 1, removed: 1 },
      { path: join(folder, "added.txt"), status: "added", added: 1, removed: 0 },
      { path: join(folder, "gone.txt"), status: "deleted", added: 0, removed: 1 },
      { path: join(folder, "old-name.txt"), status: "deleted", added: 0, removed: 1 },
      { path: join(folder, "new-name.txt"), status: "added", added: 1, removed: 0 },
    ],
  });

  const spawned = await rig.ask(chat, events, "spawn");

  expect(spawned.landed).toEqual([
    "user: spawn",
    'assistant: delegate {"task":"Count the files"}',
    "tool ok: 42 files.",
    'assistant: await {"task":null}',
    'tool ok: "completed"',
    "assistant: Counted.",
  ]);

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
