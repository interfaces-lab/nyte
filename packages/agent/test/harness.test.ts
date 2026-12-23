import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import type {
  ActivityRecord,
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
import { sendTo, settle } from "./chats.ts";
import type { Events } from "./chats.ts";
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

const openChat = (
  model: StoreModel,
  extra: Omit<Params<"chats.create">, "id" | "model" | "folder"> = {},
  active = rig,
) => active.newChat({ model, folder: tempFolder(), ...extra });

const codexCalls = (method: string) =>
  readLog(CODEX_LOG).filter((message) => message.method === method);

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
    'assistant: delegate {"title":"Look around","task":"Read the app"}',
    "tool ok: Looked around.",
  ]);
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

async function subagentRows(
  chat: IdChat,
  ready: (rows: readonly ActivityRecord[]) => boolean,
): Promise<readonly ActivityRecord[]> {
  for await (const { records } of rig.server.watch(
    "activity.watch",
    {},
    { signal: AbortSignal.any([rig.signal, AbortSignal.timeout(10_000)]) },
  )) {
    const rows = records
      .filter((row) => row.chat === chat && row.app === "subagent")
      .toSorted((left, right) => (left.title ?? "").localeCompare(right.title ?? ""));

    if (ready(rows)) return rows;
  }

  throw new Error("activity.watch ended before the subagents were shown.");
}

test("Claude's own subagents show while they work on after the reply, and their reports start a run", async () => {
  const folder = tempFolder();
  const notes = join(folder, "notes.txt");

  writeFileSync(notes, "alpha\nbeta\n");
  const { chat, events } = await rig.newChat({ model: claudeModel(), folder });
  const asked = await rig.ask(chat, events, "run agents");
  const session = fake.sessions.at(-1);
  const calls = asked.landed.filter((line) => line.startsWith("assistant: delegate"));

  if (session === undefined) throw new Error("Claude Code wasn't started.");
  expect(asked.run.status).toBe("completed");
  expect(calls).toHaveLength(2);
  expect(asked.landed.filter((line) => line.startsWith("tool"))).toEqual([
    "tool ok: Working in the background.",
    "tool ok: Working in the background.",
  ]);
  expect(asked.landed.at(-1)).toBe("assistant: Both are working.");

  const parser = (await toolResults(rig, chat))[0]?.call;

  session.sends({
    type: "system",
    subtype: "task_progress",
    task_id: "task_a",
    description: "Editing notes.txt",
  });
  const working = await subagentRows(chat, (rows) => rows.some((row) => row.msg !== undefined));

  expect(working.map(({ title, state, msg }) => [title, state, msg])).toEqual([
    ["Parser", "working", "Editing notes.txt"],
    ["Wrapper", "working", undefined],
  ]);

  await rig.server.call("activity.act", { id: working[1]?.id ?? "", action: "stop" });
  await expect.poll(() => session.stoppedTasks).toEqual(["task_b"]);

  writeFileSync(notes, "alpha\nBETA\n");
  session.sends(
    {
      type: "assistant",
      parent_tool_use_id: parser,
      message: {
        content: [
          {
            type: "tool_use",
            id: "inner",
            name: "Edit",
            input: { file_path: notes, old_string: "beta", new_string: "BETA" },
          },
        ],
      },
    },
    {
      type: "user",
      parent_tool_use_id: parser,
      message: { content: [{ type: "tool_result", tool_use_id: "inner", content: "Updated" }] },
    },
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

  expect(reported.run.status).toBe("completed");
  expect(reported.landed.slice(asked.landed.length)).toEqual([
    'assistant: await {"title":"Parser"}',
    "tool ok: The parser is faster.",
    "assistant: The parser is done.",
  ]);
  expect((await toolResults(rig, chat)).at(-1)?.edits).toEqual([
    expect.objectContaining({ path: notes, status: "modified", added: 1, removed: 1 }),
  ]);
  expect(
    (await subagentRows(chat, (rows) => rows.some((row) => row.state === "done"))).map((row) => [
      row.title,
      row.state,
    ]),
  ).toEqual([
    ["Parser", "done"],
    ["Wrapper", "working"],
  ]);

  session.sends({
    type: "system",
    subtype: "task_notification",
    task_id: "task_b",
    status: "stopped",
  });
  session.wakes("The wrapper was stopped.");
  session.wakes("Nothing is left.");
  expect((await settle(rig.server, chat, events)).run.status).toBe("completed");
  expect((await settle(rig.server, chat, events)).landed.slice(-2)).toEqual([
    "assistant: The wrapper was stopped.",
    "assistant: Nothing is left.",
  ]);
  await subagentRows(chat, (rows) => rows.length === 1);

  const { landed } = await rig.ask(chat, events, "and now?");

  expect(landed.at(-1)).toBe("assistant: Answered: and now?");
  expect(fake.sessions.at(-1)).toBe(session);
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
