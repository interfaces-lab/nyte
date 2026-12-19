import { randomUUIDv7 } from "node:crypto";
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import type {
  ActivityRecord,
  ChatsMessage,
  IdChat,
  IdEntry,
  IdRun,
  ModelsProvider,
  ModelsStep,
  StoreModel,
  StoreThinking,
} from "@nyte-ai/sdk/server";
import { planSteps } from "@nyte-ai/sdk/view";
import { ANTIGRAVITY, OPENCODE } from "../src/acp/agents.ts";
import type { AcpAgent } from "../src/acp/agents.ts";
import { acpHarness } from "../src/acp/harness.ts";
import { claudeCode } from "../src/harness/claude-code.ts";
import { codex } from "../src/harness/codex.ts";
import { harnessEngine } from "../src/harness/engine.ts";
import {
  claudeModel,
  codexModel,
  FAKE_ACP,
  FAKE_CLAUDE,
  FAKE_CODEX,
  readLog,
  tempFolder,
  toolResults,
  watchBlocked,
  working,
} from "./agents.ts";
import type { Sent } from "./agents.ts";
import { sendTo, settle } from "./chats.ts";
import type { Events } from "./chats.ts";
import { fakeClaude } from "./fixtures/fake-claude-query.ts";
import { SERVER_START_MS, startRig } from "./rig.ts";
import type { Rig } from "./rig.ts";

const dir = mkdtempSync(join(tmpdir(), "nyte-agents-test-"));
const CODEX_LOG = join(dir, "codex.jsonl");
const ACP_LOG = join(dir, "acp.jsonl");
const AUTH = join(dir, "signin-auth");
const AUTH_V2 = join(dir, "signin-v2-auth");
const ANTI: StoreModel = { provider: "antigravity", id: "m-fast" };
const OPEN: StoreModel = { provider: "opencode-acp", id: "oc/free" };
const V2: StoreModel = { provider: "v2-agent", id: "oc/pro" };

const fake = fakeClaude();
let rig: Rig;
let blocked: ReturnType<typeof watchBlocked>;
let listed: ModelsProvider[];
const engineLog: string[] = [];

function acpFake(
  id: string,
  name: string,
  env: Record<string, string>,
  base: Partial<AcpAgent> = {},
): AcpAgent {
  return {
    ...base,
    id,
    name,
    command: process.execPath,
    args: [FAKE_ACP],
    env: {
      FAKE_ACP_NAME: id,
      FAKE_ACP_LOG: ACP_LOG,
      FAKE_ACP_SESSIONS: join(dir, `${id}-sessions.json`),
      FAKE_ACP_RELEASE: join(dir, `${id}-release`),
      ...env,
    },
  };
}

const ACP_AGENTS: AcpAgent[] = [
  acpFake(
    "antigravity",
    "Antigravity",
    { FAKE_ACP_MODELS: "session", FAKE_ACP_PERMISSION: "1", FAKE_ACP_FAKE_V2_VERSION: "1" },
    ANTIGRAVITY,
  ),
  acpFake(
    "opencode-acp",
    "OpenCode",
    { FAKE_ACP_MODELS: "config", FAKE_ACP_PERMISSION: "1" },
    OPENCODE,
  ),
  acpFake("v2-agent", "V2 Agent", { FAKE_ACP_PROTOCOL: "2", FAKE_ACP_MODELS: "config" }),
  acpFake(
    "v2-signin",
    "V2 Signin",
    { FAKE_ACP_PROTOCOL: "2", FAKE_ACP_MODELS: "config", FAKE_ACP_AUTH: AUTH_V2 },
    { terminalCodeAuthMethodIds: ["terminal-login"] },
  ),
  { id: "fake-missing", name: "Missing", command: "nyte-no-such-agent-here", args: ["acp"] },
  acpFake("fake-broken", "Broken", { FAKE_ACP_INIT: "fail" }),
  acpFake(
    "fake-signin",
    "Signin",
    { FAKE_ACP_AUTH: AUTH },
    { terminalCodeAuthMethodIds: ["terminal-login"] },
  ),
  acpFake("fake-silent", "Silent", {}, { idleTimeoutMs: 300 }),
  acpFake("cold-resume", "cold-resume", { FAKE_ACP_RESUME: "resume", FAKE_ACP_EXIT_AFTER: "1" }),
  acpFake("cold-load", "cold-load", { FAKE_ACP_RESUME: "load", FAKE_ACP_EXIT_AFTER: "1" }),
  acpFake("cold-none", "cold-none", { FAKE_ACP_RESUME: "none", FAKE_ACP_EXIT_AFTER: "1" }),
  acpFake("cold-v2", "cold-v2", {
    FAKE_ACP_PROTOCOL: "2",
    FAKE_ACP_MODELS: "config",
    FAKE_ACP_EXIT_AFTER: "1",
  }),
];

const EXPECTED_IDS = [
  "antigravity",
  "opencode-acp",
  "v2-agent",
  "v2-signin",
  "fake-signin",
  "fake-silent",
  "cold-resume",
  "cold-load",
  "cold-none",
  "cold-v2",
];

const openChat = (model: StoreModel) => rig.newChat({ model, folder: tempFolder() });

const codexCalls = (method: string): Sent[] =>
  readLog(CODEX_LOG).filter((message) => message.method === method);

const acpCalls = (agent: string, method?: string): Sent[] =>
  readLog(ACP_LOG).filter(
    (message) => message.agent === agent && (method === undefined || message.method === method),
  );

function promptText(message: Sent | undefined): string {
  const blocks = message?.params?.["prompt"];

  return Array.isArray(blocks)
    ? blocks.map((block: { text?: string }) => block.text ?? "").join("\n")
    : "";
}

const sessionIn = (line: string | undefined): string =>
  /session=(\S+)/u.exec(line ?? "")?.[1] ?? "";

async function liveText(events: Events, text: string): Promise<IdRun> {
  for (;;) {
    const event = await events.next();
    const run = event.runs?.at(-1);

    if (
      run !== undefined &&
      event.live?.items.some((item) => item.kind === "text" && item.text?.includes(text)) === true
    ) {
      return run.id;
    }
  }
}

async function messages(chat: IdChat): Promise<ChatsMessage[]> {
  const { turns } = await rig.server.call("chats.read", { chat });
  const ids: IdEntry[] = [];

  for (const turn of turns ?? []) {
    const { steps } = await rig.server.call("work.list", { chat, turn: turn.id });

    for (const step of steps ?? []) {
      ids.push(step.entry);
      if (step.result !== undefined) ids.push(step.result);
    }
  }

  return Promise.all(
    ids.map(
      async (entry) => (await rig.server.call("entries.read", { chat, entry })).entry.message,
    ),
  );
}

async function editLast(chat: IdChat, events: Events, text: string) {
  const turn = (await rig.server.call("chats.read", { chat })).turns?.at(-1);

  if (turn === undefined) throw new Error(`${chat} has no turns.`);
  await rig.server.call("chats.edit", {
    chat,
    id: `entry_${randomUUIDv7()}`,
    entry: turn.id,
    text,
  });

  return settle(rig.server, chat, events);
}

async function twoTurns(provider: string): Promise<{ first: string; second: string[] }> {
  const { chat, events } = await rig.newChat({ model: { provider, id: "m-fast" } });
  const first = (await rig.ask(chat, events, "one")).landed.at(-1) ?? "";
  const second = await rig.ask(chat, events, "two");

  expect(second.run.status).toBe("completed");

  return { first, second: second.landed };
}

beforeAll(async () => {
  writeFileSync(CODEX_LOG, "");
  rig = await startRig(() => [
    harnessEngine({
      env: { ...process.env, FAKE_CODEX_LOG: CODEX_LOG },
      harnesses: [
        claudeCode({ executable: FAKE_CLAUDE, query: fake.query, uid: () => 501 }),
        codex({ executable: FAKE_CODEX }),
      ],
      log: (line) => engineLog.push(line),
    }),
    harnessEngine({
      kind: "acp",
      harnesses: ACP_AGENTS.map((agent) => acpHarness(agent)),
      log: (line) => engineLog.push(line),
    }),
  ]);
  blocked = watchBlocked(rig);
  listed = await rig.published(
    (providers) =>
      ["claude-code", "codex-cli", ...EXPECTED_IDS].every((id) =>
        providers.some((provider) => provider.id === id),
      ) && rig.providers.published().problems !== undefined,
  );
}, SERVER_START_MS);

afterAll(async () => {
  blocked.stop();
  await rig.stop();
});

interface Agent {
  readonly name: string;
  readonly model: StoreModel;
  readonly hang: string;
  readonly last: () => { readonly session: string; readonly text: string };
  readonly interrupts: () => number;
}

const CLAUDE: Agent = {
  name: "Claude Code",
  model: claudeModel(),
  hang: "sleep a while",
  last() {
    const session = fake.sessions.at(-1);

    return { session: session?.id ?? "", text: session?.prompts.at(-1) ?? "" };
  },
  interrupts: () => fake.sessions.reduce((sum, session) => sum + session.interrupts, 0),
};

const CODEX: Agent = {
  name: "Codex",
  model: codexModel(),
  hang: "sleep a while",
  last() {
    const { threadId, input } = codexCalls("turn/start").at(-1)?.params ?? {};
    const texts = Array.isArray(input) ? input.map((part: { text?: string }) => part.text) : [];

    return { session: String(threadId), text: texts.join("\n") };
  },
  interrupts: () => codexCalls("turn/interrupt").length,
};

const acpAgent = (name: string, model: StoreModel): Agent => ({
  name,
  model,
  hang: "hang",
  last() {
    const prompt = acpCalls(model.provider, "session/prompt").at(-1);

    return { session: String(prompt?.params?.["sessionId"]), text: promptText(prompt) };
  },
  interrupts: () => acpCalls(model.provider, "session/cancel").length,
});

const ANTIGRAVITY_AGENT = acpAgent("Antigravity", ANTI);
const OPENCODE_AGENT = acpAgent("OpenCode", OPEN);
const EVERY_KIND = [CLAUDE, CODEX, ANTIGRAVITY_AGENT, OPENCODE_AGENT];

test.each(EVERY_KIND)(
  "$name goes on in its session for the next turn, and starts a new one with the chat replayed when the history changes",
  async (agent) => {
    const { chat, events } = await openChat(agent.model);

    await rig.ask(chat, events, "first");
    const first = agent.last();

    await rig.ask(chat, events, "second");
    expect(agent.last()).toEqual({ session: first.session, text: "second" });

    const { run } = await editLast(chat, events, "second again");
    const fresh = agent.last();

    expect(run.status).toBe("completed");
    expect(fresh.session).not.toBe(first.session);
    expect(fresh.text).toMatch(
      /^This conversation started in another session[\s\S]*User: first[\s\S]*second again$/u,
    );
  },
);

test.each(EVERY_KIND)(
  "Stop interrupts $name, and the next turn starts a new session",
  async (agent) => {
    const { chat, events } = await openChat(agent.model);
    const interrupts = agent.interrupts();

    await sendTo(rig.server, chat, agent.hang);
    const run = await working(events);
    const hung = agent.last();

    await rig.server.call("runs.stop", { chat, run });
    await settle(rig.server, chat, events);

    expect((await rig.server.call("chats.read", { chat })).runs?.at(-1)?.status).toBe("stopped");
    expect(agent.interrupts()).toBe(interrupts + 1);

    const after = await rig.ask(chat, events, "again");

    expect(after.run.status).toBe("completed");
    expect(agent.last().session).not.toBe(hung.session);
    expect(agent.last().text).toMatch(new RegExp(`User: ${agent.hang}[\\s\\S]*again$`, "u"));
  },
);

test.each(EVERY_KIND)(
  "compacting asks a new $name session for the summary, and the next turn starts from it",
  async (agent) => {
    const { chat, events } = await openChat(agent.model);

    await rig.ask(chat, events, "hello");
    const before = agent.last();
    const id: IdEntry = `entry_${randomUUIDv7()}`;
    const { entry } = await rig.server.call("chats.compact", {
      chat,
      id,
      instructions: "Keep the numbers.",
    });
    const summarizer = agent.last();

    await settle(rig.server, chat, events);
    const after = await rig.ask(chat, events, "after");

    expect(entry).toMatchObject({ id, message: { role: "compaction" } });
    expect(JSON.stringify(entry.message)).not.toContain("echo hi");
    expect(summarizer.session).not.toBe(before.session);
    expect(summarizer.text).toMatch(
      /^You are summarizing a conversation[\s\S]*The user asked the summary to: Keep the numbers\.[\s\S]*User: hello/u,
    );
    expect(after.run.status).toBe("completed");
    expect([before.session, summarizer.session]).not.toContain(agent.last().session);
    expect(agent.last().text).toMatch(/Summary of what came before: [\s\S]*after$/u);
  },
);

test.each([
  {
    agent: CLAUDE,
    first: "hold on",
    answer: "Answered: and also this",
    release: async () => {
      await fake.sessions.at(-1)?.took(2);
      fake.release();
    },
  },
  { agent: CODEX, first: "hold on", answer: "Answered: and also this" },
  { agent: ANTIGRAVITY_AGENT, first: "steer", answer: "steered: and also this" },
])(
  "a message sent mid-turn is steered into $agent.name",
  async ({ agent, first, answer, release }) => {
    const { chat, events } = await openChat(agent.model);

    await sendTo(rig.server, chat, first);
    await working(events);
    await sendTo(rig.server, chat, "and also this");
    await release?.();

    const { landed, run } = await settle(rig.server, chat, events);

    expect(run.status).toBe("completed");
    expect(landed).toContain("user: and also this");
    expect(landed.join("\n")).toContain(answer);
  },
);

test("an agent that can't be steered gets a message sent mid-turn as its next prompt, and each prompt's plan lands", async () => {
  const { chat, events } = await openChat(OPENCODE_AGENT.model);

  await sendTo(rig.server, chat, "plan, then wait");
  await working(events);
  await sendTo(rig.server, chat, "plan again");
  writeFileSync(join(dir, `${OPEN.provider}-release`), "");

  const { landed, run } = await settle(rig.server, chat, events);

  expect(run.status).toBe("completed");
  expect(landed.filter((line) => line.includes("update_plan"))).toHaveLength(2);
  expect(landed.join("\n")).toContain("planned: plan again");
});

test("a Claude Code turn that fails with a steer still queued ends its session, so the next turn never gets that steer's answer", async () => {
  const { chat, events } = await openChat(CLAUDE.model);

  await sendTo(rig.server, chat, "hold and break");
  await working(events);
  const failed = fake.sessions.at(-1);

  await sendTo(rig.server, chat, "wait for the next message");
  await failed?.took(2);
  fake.release();
  expect((await settle(rig.server, chat, events)).run.status).toBe("failed");

  const { landed, run } = await rig.ask(chat, events, "third");

  expect(run.status).toBe("completed");
  expect(landed.join("\n")).not.toContain("Answered the message before.");
  expect(landed.join("\n")).toContain("Answered: third");
  expect(failed?.closed).toBe(true);
});

test.each([
  {
    agent: CODEX,
    ask: "ask me",
    msg: "Red or blue?",
    action: "option_1",
    answer: "You chose Blue",
  },
  {
    agent: ANTIGRAVITY_AGENT,
    ask: "question",
    msg: "Ship it?",
    action: "yes",
    answer: "answer=yes",
  },
])(
  "a question $agent.name asks reaches the owner, and the answer goes back",
  async ({ agent, ask, msg, action, answer }) => {
    const { chat, events } = await openChat(agent.model);
    const shown = blocked.next();

    await sendTo(rig.server, chat, ask);
    const question = await shown;

    expect(question).toMatchObject({ kind: "question", msg, chat });
    await rig.server.call("activity.act", { id: question.id, action });

    const { landed, run } = await settle(rig.server, chat, events);

    expect(run.status).toBe("completed");
    expect(landed).toContain(`assistant: ${answer}`);
  },
);

test.each([
  { one: CLAUDE, other: ANTIGRAVITY_AGENT },
  { one: CODEX, other: OPENCODE_AGENT },
])(
  "a chat that moves from $one.name to $other.name and back never resumes the other's session",
  async ({ one, other }) => {
    const { chat, events } = await openChat(one.model);

    await rig.ask(chat, events, "first");
    const started = one.last();

    await rig.server.call("chats.update", { chat, model: other.model });
    await rig.ask(chat, events, "second");
    expect(other.last().text).toMatch(
      /^This conversation started in another session[\s\S]*User: first[\s\S]*second$/u,
    );

    await rig.server.call("chats.update", { chat, model: one.model });
    await rig.ask(chat, events, "third");
    expect(one.last().session).not.toBe(started.session);
    expect(one.last().text).toMatch(/User: first[\s\S]*User: second[\s\S]*third$/u);
  },
);

test("only agents whose launch works are listed, with models from the session's models or its config options", () => {
  expect(
    listed.filter((provider) => provider.kind === "acp").map((provider) => provider.id),
  ).toEqual(EXPECTED_IDS);

  expect(listed.find((provider) => provider.id === "antigravity")).toMatchObject({
    kind: "acp",
    configured: true,
    models: [
      {
        id: "m-fast",
        name: "Fast",
        images: true,
        steer: true,
        thinking: ["low", "high"],
        default_thinking: "low",
      },
      {
        id: "m-deep",
        name: "Deep",
        images: true,
        steer: true,
        thinking: ["low", "medium", "high", "xhigh"],
      },
    ],
  });

  expect(listed.find((provider) => provider.id === "opencode-acp")?.models).toMatchObject([
    { id: "oc/free", name: "Free model", images: true },
    { id: "oc/pro", name: "Pro model", images: true, thinking: ["off", "low", "high"] },
  ]);

  expect(rig.providers.published().problems).toEqual([
    { provider: "fake-broken", message: expect.stringContaining("this build is broken") },
  ]);
  expect(engineLog.some((line) => line.includes("nyte-no-such-agent-here"))).toBe(true);
});

test("every listed model does a turn, with the nearest thinking level it offers applied", async () => {
  const cases: [StoreModel, StoreThinking, string][] = [
    [{ provider: "antigravity", id: "m-deep" }, "xhigh", "xhigh"],
    [ANTI, "xhigh", "high"],
    [{ provider: "opencode-acp", id: "oc/pro" }, "high", "high"],
    [{ provider: "opencode-acp", id: "oc/pro" }, "off", "none"],
  ];

  for (const [model, thinking, expected] of cases) {
    const { chat, events } = await rig.newChat({ model, thinking });
    const { landed, run } = await rig.ask(chat, events, "hello");
    expect(run.status).toBe("completed");
    expect(landed[1]).toMatch(
      new RegExp(
        `^assistant: \\(thinking thinking about it\\) model=${model.id} thinking=${expected} session=${model.provider}-`,
        "u",
      ),
    );
  }

  const offChat = await rig.newChat({ model: ANTI, thinking: "high" });
  const beforeOff = await rig.ask(offChat.chat, offChat.events, "first");
  expect(beforeOff.run.status).toBe("completed");
  expect(beforeOff.landed[1]).toContain("thinking=high");

  const configCallsBeforeOff = acpCalls("antigravity", "session/set_config_option").length;
  await rig.server.call("chats.update", { chat: offChat.chat, thinking: "off" });
  const afterOff = await rig.ask(offChat.chat, offChat.events, "second");
  expect(afterOff.run.status).toBe("completed");
  expect(afterOff.landed.at(-1)).toContain("thinking=high");
  expect(acpCalls("antigravity", "session/set_config_option").slice(configCallsBeforeOff)).toEqual(
    [],
  );

  expect(
    acpCalls("antigravity", "session/set_model").map((message) => message.params?.["modelId"]),
  ).toContain("m-deep");
  expect(
    acpCalls("antigravity", "session/set_config_option").map((message) => message.params),
  ).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ configId: "thought_level", value: "xhigh" }),
    ]),
  );
  expect(
    acpCalls("opencode-acp", "session/set_config_option").map((message) => message.params),
  ).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ configId: "model", value: "oc/pro" }),
      expect.objectContaining({ configId: "effort", value: "high" }),
    ]),
  );
});

test("text, thinking, tool calls and their results land in order, and every permission is allowed with no question", async () => {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), "nyte-acp-chat-")));
  const sentBefore = acpCalls("antigravity").length;
  const { chat, events } = await rig.newChat({ model: ANTI, folder });
  const watching = new AbortController();
  const seen: ActivityRecord[] = [];
  const watched = (async () => {
    for await (const { records } of rig.server.watch(
      "activity.watch",
      {},
      { signal: watching.signal },
    )) {
      seen.push(...records.filter((record) => record.chat === chat));
    }
  })().catch(() => undefined);

  const { landed, run } = await rig.ask(chat, events, "tool");
  watching.abort();
  await watched;

  expect(run.status).toBe("completed");
  expect(landed).toEqual([
    "user: tool",
    'assistant: (thinking planning) shell {"command":"echo hi"}',
    "tool ok: hi\n",
    `assistant: edit {"path":"${folder}/a.txt"}`,
    `tool ok: Edited ${folder}/a.txt`,
    "assistant: done",
  ]);
  expect(seen).toEqual([]);

  const edited = (await toolResults(rig, chat)).find((message) => message.name === "edit");
  expect(edited?.edits).toMatchObject([{ path: `${folder}/a.txt` }]);

  const answers = acpCalls("antigravity")
    .slice(sentBefore)
    .filter(
      (message) =>
        typeof message.id === "string" &&
        message.id.startsWith("fake-") &&
        message.result !== undefined,
    );
  expect(answers.length).toBeGreaterThanOrEqual(2);
  for (const answer of answers) {
    expect(answer.result).toEqual({ outcome: { outcome: "selected", optionId: "always" } });
  }
});

test("a refusal fails the turn after what the agent wrote", async () => {
  const { chat, events } = await rig.newChat({ model: ANTI });
  const { landed, run } = await rig.ask(chat, events, "refuse");
  expect(run).toMatchObject({ status: "failed", error: "Antigravity refused to answer this." });
  expect(landed).toContain("assistant: no");
});

test("an agent that dies mid-turn fails the turn with what it said", async () => {
  const { chat, events } = await rig.newChat({ model: ANTI });
  const { run } = await rig.ask(chat, events, "die");
  expect(run).toMatchObject({
    status: "failed",
    error: expect.stringContaining("crashed mid-turn"),
  });
});

test("an agent that sends nothing for too long fails the turn", async () => {
  const { chat, events } = await rig.newChat({ model: { provider: "fake-silent", id: "m-fast" } });
  const { run } = await rig.ask(chat, events, "silent");
  expect(run).toMatchObject({
    status: "failed",
    error: expect.stringContaining("Silent sent nothing for 0 seconds"),
  });
});

test("a session whose process has gone is resumed from its checkpoint, without a replay", async () => {
  const { first, second } = await twoTurns("cold-resume");
  const session = sessionIn(first);
  expect(sessionIn(second.at(-1))).toBe(session);
  expect(second.at(-1)).not.toContain("replayed");
  expect(
    acpCalls("cold-resume", "session/resume").map((message) => message.params?.["sessionId"]),
  ).toEqual([session]);
});

test("an agent that can only load a session has the history it replays dropped", async () => {
  const { first, second } = await twoTurns("cold-load");
  expect(sessionIn(second.at(-1))).toBe(sessionIn(first));
  expect(second.join("\n")).not.toContain("OLD HISTORY");
  expect(acpCalls("cold-load", "session/load")).toHaveLength(1);
});

test("an agent that can't resume gets a new session with the chat replayed", async () => {
  const { first, second } = await twoTurns("cold-none");
  expect(sessionIn(second.at(-1))).not.toBe(sessionIn(first));
  expect(second.at(-1)).toContain("replayed");
});

test("a refresh while another is going joins it: each agent is started once for both", async () => {
  const before = acpCalls("cold-resume", "initialize").length;
  const stopping = new AbortController();
  await Promise.all([
    rig.providers.refresh(stopping.signal),
    rig.providers.refresh(stopping.signal),
  ]);
  expect(acpCalls("cold-resume", "initialize").length - before).toBe(1);
});

async function login(
  method: string,
  answers: (step: ModelsStep) => string | undefined,
  provider = "fake-signin",
): Promise<ModelsStep[]> {
  const id = `login_${randomUUIDv7()}`;
  const steps: ModelsStep[] = [];
  for await (const step of rig.server.watch("accounts.login", {
    id,
    provider,
    method,
    browser: "host",
  })) {
    steps.push(step);
    const answer = answers(step);
    if (answer !== undefined) await rig.server.call("accounts.answer", { id, value: answer });
  }
  return steps;
}

const signin = (): ModelsProvider | undefined =>
  rig.providers.published().providers.find((provider) => provider.id === "fake-signin");

test("signing in lets the owner choose the agent's method, and its models appear after", async () => {
  expect(signin()).toMatchObject({
    configured: false,
    sign_in: [{ method: "agent", name: "Sign in with Signin" }],
    accounts: [],
    models: [],
  });

  const steps = await login("agent", (step) => (step.type === "choose" ? "browser" : undefined));
  expect(steps.at(-1)).toMatchObject({ type: "done" });
  expect(steps[0]).toMatchObject({
    type: "choose",
    options: [
      { id: "browser", label: "Continue in the browser" },
      { id: "api-key", label: "API key" },
      { id: "terminal-login", label: "Log in from the terminal" },
    ],
  });
  expect(acpCalls("fake-signin", "authenticate").map((message) => message.params)).toEqual([
    { methodId: "browser" },
  ]);
  expect(signin()).toMatchObject({
    configured: true,
    sign_in: [],
    accounts: [
      { id: "dev@example.test", label: "dev@example.test", method: "agent", active: true },
    ],
    models: [{ id: "m-fast" }, { id: "m-deep" }],
  });

  await rig.server.call("accounts.remove", {
    provider: "fake-signin",
    account: "dev@example.test",
  });
  expect(acpCalls("fake-signin", "logout")).toHaveLength(1);
  expect(signin()).toMatchObject({ configured: false, models: [] });
});

test("a method the agent refuses fails the sign-in with what it said", async () => {
  const steps = await login("agent", (step) => (step.type === "choose" ? "api-key" : undefined));
  expect(steps.at(-1)).toEqual({
    type: "failed",
    message: "Signin couldn't sign in with API key: API_KEY is not set",
  });
  expect(signin()).toMatchObject({ configured: false });
});

test("a terminal sign-in that prints a link is relayed: the owner opens it and pastes the code", async () => {
  const steps = await login("agent", (step) =>
    step.type === "choose" ? "terminal-login" : step.type === "paste" ? "good-code" : undefined,
  );
  expect(steps.map((step) => step.type)).toEqual(["choose", "open", "paste", "waiting", "done"]);
  expect(steps[1]).toMatchObject({ url: "https://example.test/login?state=s1" });
  expect(signin()).toMatchObject({
    configured: true,
    models: [{ id: "m-fast" }, { id: "m-deep" }],
  });
});

test("running a turn before initial probing finishes probes on demand instead of failing as missing", async () => {
  const antigravity = ACP_AGENTS.find((agent) => agent.id === "antigravity");

  if (antigravity === undefined) throw new Error("Missing antigravity test agent.");
  const cold = harnessEngine({
    kind: "acp",
    harnesses: [acpHarness(antigravity)],
    log: () => undefined,
  });
  const coldRig = await startRig(() => [{ ...cold, refresh: () => Promise.resolve() }]);

  try {
    const folder = realpathSync(mkdtempSync(join(tmpdir(), "nyte-acp-cold-")));
    const { chat, events } = await coldRig.newChat({ model: ANTI, folder });
    const { landed, run } = await coldRig.ask(chat, events, "cold start");

    expect(run.status).toBe("completed");
    expect(landed.at(-1)).toMatch(/^assistant: .*model=m-fast/u);
  } finally {
    await coldRig.stop();
  }
});

test("ACP v2 negotiates config options, async prompts, plans, compaction, subagents, terminals, and v2 diffs", async () => {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), "nyte-acp-v2-")));
  const { chat, events } = await rig.newChat({ model: V2, thinking: "high", folder });
  const watching = new AbortController();
  const jobRecords: ActivityRecord[] = [];
  const watched = (async () => {
    for await (const { records } of rig.server.watch(
      "activity.watch",
      {},
      { signal: watching.signal },
    )) {
      jobRecords.push(...records.filter((record) => record.chat === chat && record.app === "job"));
    }
  })().catch(() => undefined);

  const { landed, run } = await rig.ask(chat, events, "v2-features");
  watching.abort();
  await watched;

  expect(run.status).toBe("completed");
  expect(landed.at(-1)).toBe("assistant: all good");

  const init = acpCalls("v2-agent", "initialize").at(0);
  expect(init?.params).toMatchObject({
    protocolVersion: 2,
    info: { name: "nyte" },
    clientInfo: { name: "nyte" },
  });
  expect(
    acpCalls("v2-agent", "session/set_config_option").map((message) => message.params),
  ).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ configId: "model", type: "id", value: "oc/pro" }),
      expect.objectContaining({ configId: "effort", type: "id", value: "high" }),
    ]),
  );

  const stored = await messages(chat);
  const planCall = stored
    .flatMap((message) => message.parts)
    .find((part) => part.type === "tool_call" && part.name === "update_plan");
  expect(planCall).toBeDefined();
  expect(planSteps(planCall?.input ?? null)).toEqual([
    { text: "Inspect protocol", status: "done" },
    { text: "Wire updates", status: "active" },
  ]);

  const delegateCalls = stored
    .flatMap((message) => message.parts)
    .filter((part) => part.type === "tool_call" && part.name === "delegate");
  expect(delegateCalls).toHaveLength(1);
  expect(delegateCalls[0]?.input).toEqual({ title: "Audit types" });

  const shellCalls = stored
    .flatMap((message) => message.parts)
    .filter((part) => part.type === "tool_call" && part.name === "shell");
  expect(shellCalls.map((call) => call.input)).toEqual([
    { command: "echo linked" },
    { command: "pnpm test" },
    { command: "false" },
  ]);

  const shellResults = stored.filter(
    (message) => message.role === "tool" && message.name === "shell",
  );
  expect(shellResults.map((message) => message.parts)).toEqual([
    [{ type: "text", text: "linked output\n" }],
    [{ type: "text", text: "passing\n" }],
    [{ type: "text", text: "Exited with code 2." }],
  ]);

  const chunkedResult = stored.find(
    (message) => message.role === "tool" && message.name === "read",
  );
  expect(chunkedResult?.parts).toEqual([{ type: "text", text: "Hello world" }]);

  const edited = stored.find((message) => message.role === "tool" && message.name === "edit");
  expect(edited?.edits).toMatchObject([{ path: `${folder}/b.txt` }]);

  const compacted = stored.filter((message) => message.role === "compaction");
  expect(compacted).toHaveLength(1);
  expect(compacted[0]?.parts).toEqual([{ type: "text", text: "Compacted earlier work." }]);

  const v2PermissionAnswer = acpCalls("v2-agent").find(
    (message) =>
      typeof message.id === "string" &&
      message.id.startsWith("fake-") &&
      message.result !== undefined,
  );
  expect(v2PermissionAnswer?.result).toEqual({
    outcome: { outcome: "selected", optionId: "allow" },
  });

  expect(jobRecords.some((record) => record.state === "done" && record.title === "pnpm test")).toBe(
    true,
  );
  expect(jobRecords.some((record) => record.msg === "Exited with code 0.")).toBe(true);
  expect(
    jobRecords.some(
      (record) =>
        record.state === "error" &&
        record.title === "false" &&
        record.msg === "Exited with code 2.",
    ),
  ).toBe(true);
});

test("ACP v2 state_update error, process crash, Stop cancel, and cold resume work cleanly", async () => {
  const errChat = await rig.newChat({ model: V2 });
  const errTurn = await rig.ask(errChat.chat, errChat.events, "v2-error");

  expect(errTurn.run).toMatchObject({ status: "failed", error: "v2 exploded" });
  expect(errTurn.landed).toContain("assistant: partial");

  const crashChat = await rig.newChat({ model: V2 });
  const crashTurn = await rig.ask(crashChat.chat, crashChat.events, "die");

  expect(crashTurn.run).toMatchObject({
    status: "failed",
    error: expect.stringContaining("crashed mid-turn"),
  });

  const stopChat = await rig.newChat({ model: V2 });

  await sendTo(rig.server, stopChat.chat, "hang");
  const runId = await liveText(stopChat.events, "waiting");

  await rig.server.call("runs.stop", { chat: stopChat.chat, run: runId });
  while (
    (await stopChat.events.next()).runs?.find((each) => each.id === runId)?.status !== "stopped"
  ) {
    continue;
  }
  expect(acpCalls("v2-agent", "session/cancel").length).toBeGreaterThan(0);

  const coldChat = await rig.newChat({ model: { provider: "cold-v2", id: "oc/free" } });
  const coldFirst = (await rig.ask(coldChat.chat, coldChat.events, "one")).landed.at(-1) ?? "";
  const coldSecond = await rig.ask(coldChat.chat, coldChat.events, "two");
  const coldSession = sessionIn(coldFirst);

  expect(coldSecond.run.status).toBe("completed");
  expect(sessionIn(coldSecond.landed.at(-1))).toBe(coldSession);
  expect(coldSecond.landed.at(-1)).not.toContain("replayed");
  expect(
    acpCalls("cold-v2", "session/resume").map((message) => message.params?.["sessionId"]),
  ).toEqual([coldSession]);
});

test("ACP v2 sign-in and logout route to auth/login and auth/logout, and terminal login works", async () => {
  const steps = await login(
    "agent",
    (step) => (step.type === "choose" ? "browser" : undefined),
    "v2-signin",
  );
  expect(steps.at(-1)).toMatchObject({ type: "done" });
  expect(acpCalls("v2-signin", "auth/login").map((message) => message.params)).toEqual([
    { methodId: "browser" },
  ]);

  await rig.server.call("accounts.remove", {
    provider: "v2-signin",
    account: "dev@example.test",
  });
  expect(acpCalls("v2-signin", "auth/logout")).toHaveLength(1);

  const terminalSteps = await login(
    "agent",
    (step) =>
      step.type === "choose" ? "terminal-login" : step.type === "paste" ? "good-code" : undefined,
    "v2-signin",
  );
  expect(terminalSteps.map((step) => step.type)).toEqual([
    "choose",
    "open",
    "paste",
    "waiting",
    "done",
  ]);
});
