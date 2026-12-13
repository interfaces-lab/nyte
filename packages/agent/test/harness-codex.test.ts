import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, test } from "vitest";
import type { ModelsProvider } from "@nyte-ai/sdk/server";
import { claudeCode } from "../src/harness/claude-code.ts";
import { codex, FULL_ACCESS_APPROVALS } from "../src/harness/codex.ts";
import { harnessEngine } from "../src/harness/engine.ts";
import { sendTo, settle } from "./chats.ts";
import { fakeClaude } from "./fixtures/fake-claude-query.ts";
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

const FAKE_CODEX = fileURLToPath(new URL("fixtures/fake-codex-app-server.mjs", import.meta.url));

const FAKE_CLAUDE = fileURLToPath(new URL("fixtures/fake-claude.mjs", import.meta.url));

const LOG = join(mkdtempSync(join(tmpdir(), "nyte-fake-codex-")), "codex.jsonl");

const claude = fakeClaude();

let rig: Rig;

let blocked: Blocked;

let listed: ModelsProvider;

interface Sent {
  readonly id?: number;
  readonly method?: string;
  readonly params?: Record<string, unknown>;
  readonly result?: Record<string, unknown>;
}

function sent(): Sent[] {
  return readFileSync(LOG, "utf8")
    .split("\n")
    .filter((line) => line !== "")
    .map((line): Sent => JSON.parse(line));
}

function calls(method: string): Sent[] {
  return sent().filter((message) => message.method === method);
}

const model = (id = "fake-mini") => ({ provider: "codex-cli", id });

beforeAll(async () => {
  writeFileSync(LOG, "");
  rig = await startRig((link) => [
    harnessEngine({
      link,
      env: { ...process.env, FAKE_CODEX_LOG: LOG },
      harnesses: [
        claudeCode({ executable: FAKE_CLAUDE, query: claude.query, uid: () => 501 }),
        codex({ executable: FAKE_CODEX }),
      ],
      log: () => undefined,
    }),
  ]);
  blocked = watchBlocked(rig);

  const providers = await rig.published((published) =>
    ["codex-cli", "claude-code"].every((id) => published.some((provider) => provider.id === id)),
  );
  const found = providers.find((provider) => provider.id === "codex-cli");

  if (found === undefined) throw new Error("Codex wasn't published.");
  listed = found;
}, SERVER_START_MS);

afterAll(async () => {
  blocked.stop();
  await rig.stop();
});

test("Codex installed and signed in is listed with every page of its visible models", () => {
  expect(listed).toMatchObject({
    kind: "harness",
    name: "Codex",
    configured: true,
    sign_in: [],
    accounts: [],
  });
  expect(listed.models).toEqual([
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
  ]);
});

test("Codex signed out, or not installed, isn't listed, and the log says why", async () => {
  const lines: string[] = [];
  const signedOut = harnessEngine({
    env: { ...process.env, FAKE_CODEX_SIGNED_OUT: "1" },
    harnesses: [codex({ executable: FAKE_CODEX })],
    log: (line) => lines.push(line),
  });
  const missing = harnessEngine({
    harnesses: [codex({ executable: "/nonexistent/codex" })],
    log: (line) => lines.push(line),
  });

  await signedOut.refresh(AbortSignal.timeout(10_000));
  await missing.refresh(AbortSignal.timeout(10_000));

  expect(signedOut.list().providers).toEqual([]);
  expect(missing.list().providers).toEqual([]);
  expect(lines).toEqual([
    expect.stringContaining("Codex isn't signed in. Run `codex login`"),
    expect.stringContaining("Codex isn't installed."),
  ]);
});

test("a turn with every listed model lands thinking, text, the command and its output in order", async () => {
  for (const offered of listed.models) {
    const folder = tempFolder();
    const { chat, events } = await rig.newChat({ model: model(offered.id), folder });
    const { landed, run } = await rig.ask(chat, events, `hello ${offered.id}`);

    expect(run.status).toBe("completed");
    expect(landed).toEqual([
      `user: hello ${offered.id}`,
      `assistant: (thinking Let me run it.) Running it. shell ${JSON.stringify({ command: "/bin/zsh -lc 'echo hi'", cwd: folder })}`,
      "tool ok: hi\n",
      `assistant: Answered: hello ${offered.id}`,
    ]);
    expect(run.usage).toMatchObject({ input: 15, output: 10, cache_read: 5, cache_write: 1 });
  }
});

test("Codex runs in full access, and the approvals it still asks for are accepted with no question for the owner", async () => {
  const folder = tempFolder();
  const { chat, events } = await rig.newChat({ model: model(), folder, thinking: "high" });

  writeFileSync(LOG, "");
  const { run } = await rig.ask(chat, events, "run something");
  const log = sent();
  const threadStart = calls("thread/start").at(-1)?.params;
  const turnStart = calls("turn/start").at(-1)?.params;

  expect(run.status).toBe("completed");
  expect(calls("initialize")[0]?.params).toMatchObject({ capabilities: { experimentalApi: true } });
  expect(threadStart).toMatchObject({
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
  expect(turnStart).toMatchObject({
    model: "fake-mini",
    effort: "high",
    summary: "auto",
    cwd: folder,
    approvalPolicy: {
      granular: {
        sandbox_approval: false,
        rules: false,
        skill_approval: false,
        request_permissions: false,
        mcp_elicitations: true,
      },
    },
    approvalsReviewer: "user",
    sandboxPolicy: { type: "dangerFullAccess" },
  });
  expect(
    log.filter((message) => message.method === undefined).map((message) => message.result),
  ).toEqual([{ decision: "accept" }, { action: "accept", content: {}, _meta: null }]);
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
    error: expect.stringContaining("Codex runs its own tools, which Nyte can't hold back"),
  });
  expect(sent()).toEqual([]);
});

test("a second turn goes on in the same thread, and an edited history starts a fresh one with the replay", async () => {
  const { chat, events } = await rig.newChat({ model: model(), folder: tempFolder() });

  writeFileSync(LOG, "");
  await rig.ask(chat, events, "first");
  await rig.ask(chat, events, "second");

  const [one, two] = calls("turn/start").map((call) => call.params);

  expect(calls("thread/start")).toHaveLength(1);
  expect(two?.["threadId"]).toBe(one?.["threadId"]);
  expect(two?.["input"]).toEqual([{ type: "text", text: "second", text_elements: [] }]);

  await editAndSettle(rig, chat, events, await lastUserEntry(rig, chat), "second again");
  const fresh = calls("turn/start").at(-1)?.params;

  expect(calls("thread/start")).toHaveLength(2);
  expect(fresh?.["threadId"]).not.toBe(one?.["threadId"]);
  expect(JSON.stringify(fresh?.["input"])).toMatch(
    /This conversation started in another session.*User: first.*second again/u,
  );
});

test("a message sent while Codex works is steered into its turn", async () => {
  const { chat, events } = await rig.newChat({ model: model(), folder: tempFolder() });

  writeFileSync(LOG, "");
  await sendTo(rig.server, chat, "hold on");
  await runningTool(events);
  await sendTo(rig.server, chat, "and also this");

  const { landed, run } = await settle(rig.server, chat, events);

  expect(run.status).toBe("completed");
  expect(calls("turn/steer").map((call) => call.params?.["input"])).toEqual([
    [{ type: "text", text: "and also this", text_elements: [] }],
  ]);
  expect(landed.at(-1)).toBe("assistant: Answered: and also this");
  expect(calls("turn/start")).toHaveLength(1);
});

test("Stop interrupts Codex, the run reads stopped, and the next turn starts a fresh thread", async () => {
  const { chat, events } = await rig.newChat({ model: model(), folder: tempFolder() });

  writeFileSync(LOG, "");
  await sendTo(rig.server, chat, "sleep a while");
  const run = await runningTool(events);

  await rig.server.call("runs.stop", { chat, run });

  expect((await rig.server.call("chats.read", { chat })).runs?.at(-1)?.status).toBe("stopped");
  expect(calls("turn/interrupt")).toHaveLength(1);
  await settle(rig.server, chat, events);

  await sendTo(rig.server, chat, "again");
  const after = await settle(rig.server, chat, events);

  expect(after.run.status).toBe("completed");
  expect(calls("thread/start")).toHaveLength(2);
  expect(calls("thread/resume")).toEqual([]);
});

test("a turn Codex fails ends the run with its class", async () => {
  const { chat, events } = await rig.newChat({ model: model(), folder: tempFolder() });
  const { run } = await rig.ask(chat, events, "fail");

  expect(run).toMatchObject({
    status: "failed",
    error: "Codex ended the turn with an error: You've hit your usage limit.",
    failure: "quota",
  });
});

test("a question Codex asks reaches the owner, and the answer goes back", async () => {
  const { chat, events } = await rig.newChat({ model: model(), folder: tempFolder() });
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
  const { chat, events } = await rig.newChat({
    model: { provider: "claude-code", id: "haiku" },
    folder: tempFolder(),
  });

  await rig.ask(chat, events, "first");
  const claudeSession = claude.sessions.at(-1);

  writeFileSync(LOG, "");
  await rig.server.call("chats.update", { chat, model: model() });
  await rig.ask(chat, events, "second");

  expect(calls("thread/resume")).toEqual([]);
  expect(JSON.stringify(calls("turn/start").at(-1)?.params?.["input"])).toMatch(
    /This conversation started in another session.*User: first.*second/u,
  );

  await rig.server.call("chats.update", { chat, model: { provider: "claude-code", id: "haiku" } });
  await rig.ask(chat, events, "third");
  const back = claude.sessions.at(-1);

  expect(back).not.toBe(claudeSession);
  expect(back?.options.resume).toBeUndefined();
  expect(back?.prompts[0]).toMatch(
    /User: first[\s\S]*User: second[\s\S]*Assistant: Answered: second[\s\S]*third$/u,
  );
});

test(
  "a thread closed while idle is resumed from its checkpoint",
  async () => {
    const idle = await startRig((link) => [
      harnessEngine({
        link,
        env: { ...process.env, FAKE_CODEX_LOG: LOG },
        harnesses: [codex({ executable: FAKE_CODEX })],
        idleMs: 0,
        log: () => undefined,
      }),
    ]);

    try {
      await idle.published((published) =>
        published.some((provider) => provider.id === "codex-cli"),
      );
      const { chat, events } = await idle.newChat({ model: model(), folder: tempFolder() });

      writeFileSync(LOG, "");
      await idle.ask(chat, events, "first");
      const thread = calls("turn/start")[0]?.params?.["threadId"];

      await idle.ask(chat, events, "second");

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
