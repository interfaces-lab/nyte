import { randomUUIDv7 } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, test } from "vitest";
import type {
  ActivityRecord,
  ChatsMessage,
  IdChat,
  IdEntry,
  ModelsProvider,
  ModelsStep,
  StoreModel,
  StoreThinking,
} from "@nyte-ai/sdk/server";
import { planSteps } from "@nyte-ai/sdk/view";
import { ANTIGRAVITY, OPENCODE } from "../src/acp/agents.ts";
import type { AcpAgent } from "../src/acp/agents.ts";
import { acpEngine } from "../src/acp/engine.ts";
import { sendTo, settle, transcript } from "./chats.ts";
import type { Events } from "./chats.ts";
import { SERVER_START_MS, startRig } from "./rig.ts";
import type { Rig } from "./rig.ts";

const FAKE = fileURLToPath(new URL("./fixtures/fake-acp-agent.mjs", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "nyte-acp-test-"));
const LOG = join(dir, "received.jsonl");
const AUTH = join(dir, "signin-auth");
const AUTH_V2 = join(dir, "signin-v2-auth");
const ANTI: StoreModel = { provider: "antigravity", id: "m-fast" };
const OPEN: StoreModel = { provider: "opencode-acp", id: "oc/free" };
const V2: StoreModel = { provider: "v2-agent", id: "oc/pro" };

function fake(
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
    args: [FAKE],
    env: {
      FAKE_ACP_NAME: id,
      FAKE_ACP_LOG: LOG,
      FAKE_ACP_SESSIONS: join(dir, `${id}-sessions.json`),
      ...env,
    },
  };
}

const AGENTS: AcpAgent[] = [
  fake(
    "antigravity",
    "Antigravity",
    { FAKE_ACP_MODELS: "session", FAKE_ACP_PERMISSION: "1", FAKE_ACP_FAKE_V2_VERSION: "1" },
    ANTIGRAVITY,
  ),
  fake(
    "opencode-acp",
    "OpenCode",
    { FAKE_ACP_MODELS: "config", FAKE_ACP_PERMISSION: "1" },
    OPENCODE,
  ),
  fake("v2-agent", "V2 Agent", { FAKE_ACP_PROTOCOL: "2", FAKE_ACP_MODELS: "config" }),
  fake(
    "v2-signin",
    "V2 Signin",
    { FAKE_ACP_PROTOCOL: "2", FAKE_ACP_MODELS: "config", FAKE_ACP_AUTH: AUTH_V2 },
    { terminalCodeAuthMethodIds: ["terminal-login"] },
  ),
  { id: "fake-missing", name: "Missing", command: "nyte-no-such-agent-here", args: ["acp"] },
  fake("fake-broken", "Broken", { FAKE_ACP_INIT: "fail" }),
  fake(
    "fake-signin",
    "Signin",
    { FAKE_ACP_AUTH: AUTH },
    { terminalCodeAuthMethodIds: ["terminal-login"] },
  ),
  fake("fake-silent", "Silent", {}, { idleTimeoutMs: 300 }),
  fake("cold-resume", "cold-resume", { FAKE_ACP_RESUME: "resume", FAKE_ACP_EXIT_AFTER: "1" }),
  fake("cold-load", "cold-load", { FAKE_ACP_RESUME: "load", FAKE_ACP_EXIT_AFTER: "1" }),
  fake("cold-none", "cold-none", { FAKE_ACP_RESUME: "none", FAKE_ACP_EXIT_AFTER: "1" }),
  fake("cold-v2", "cold-v2", {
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

interface Received {
  readonly agent: string;
  readonly id?: string | number;
  readonly method?: string;
  readonly params?: Record<string, unknown>;
  readonly result?: Record<string, unknown>;
}

function received(agent: string, method?: string): Received[] {
  if (!existsSync(LOG)) return [];
  return readFileSync(LOG, "utf8")
    .split("\n")
    .filter((line) => line !== "")
    .map((line): Received => JSON.parse(line))
    .filter(
      (message) => message.agent === agent && (method === undefined || message.method === method),
    );
}

function promptText(message: Received): string {
  const blocks = message.params?.["prompt"];
  return Array.isArray(blocks)
    ? blocks.map((block: { text?: string }) => block.text ?? "").join("\n")
    : "";
}

const sessionIn = (line: string | undefined): string =>
  /session=(\S+)/u.exec(line ?? "")?.[1] ?? "";

let rig: Rig;
let listed: ModelsProvider[];
const engineLog: string[] = [];

beforeAll(async () => {
  rig = await startRig(() => [acpEngine({ agents: AGENTS, log: (line) => engineLog.push(line) })]);
  listed = await rig.published(
    (providers) =>
      EXPECTED_IDS.every((id) => providers.some((provider) => provider.id === id)) &&
      rig.providers.published().problems !== undefined,
  );
}, SERVER_START_MS);

afterAll(async () => {
  await rig.stop();
});

async function liveText(events: Events, text: string): Promise<string> {
  for (;;) {
    const event = await events.next();
    const run = event.runs?.at(-1);
    if (
      event.live?.items.some((item) => item.kind === "text" && item.text?.includes(text)) ===
        true &&
      run !== undefined
    ) {
      return run.id;
    }
  }
}

async function messages(chat: IdChat): Promise<ChatsMessage[]> {
  const { turns } = await rig.server.call("chats.read", { chat });
  const ids: IdEntry[] = [];
  for (const turn of turns) {
    const { steps } = await rig.server.call("work.list", { chat, turn: turn.id });
    for (const step of steps) {
      if (step.entry !== undefined) ids.push(step.entry);
      if (step.result !== undefined) ids.push(step.result);
    }
  }
  return Promise.all(
    ids.map(
      async (entry) => (await rig.server.call("entries.read", { chat, entry })).entry.message,
    ),
  );
}

async function twoTurns(provider: string): Promise<{ first: string; second: string[] }> {
  const { chat, events } = await rig.newChat({ model: { provider, id: "m-fast" } });
  const first = (await rig.ask(chat, events, "one")).landed.at(-1) ?? "";
  const second = await rig.ask(chat, events, "two");
  expect(second.run.status).toBe("completed");
  return { first, second: second.landed };
}

test("only agents whose launch works are listed, with models from the session's models or its config options", () => {
  expect(listed.map((provider) => provider.id)).toEqual(EXPECTED_IDS);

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

  expect(listed.find((provider) => provider.id === "opencode-acp")?.models).toEqual([
    { id: "oc/free", name: "Free model", context_window: 0, max_tokens: 0, images: true },
    {
      id: "oc/pro",
      name: "Pro model",
      context_window: 0,
      max_tokens: 0,
      images: true,
      thinking: ["off", "low", "high"],
    },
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

  const configCallsBeforeOff = received("antigravity", "session/set_config_option").length;
  await rig.server.call("chats.update", { chat: offChat.chat, thinking: "off" });
  const afterOff = await rig.ask(offChat.chat, offChat.events, "second");
  expect(afterOff.run.status).toBe("completed");
  expect(afterOff.landed.at(-1)).toContain("thinking=high");
  expect(received("antigravity", "session/set_config_option").slice(configCallsBeforeOff)).toEqual(
    [],
  );

  expect(
    received("antigravity", "session/set_model").map((message) => message.params?.["modelId"]),
  ).toContain("m-deep");
  expect(
    received("antigravity", "session/set_config_option").map((message) => message.params),
  ).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ configId: "thought_level", value: "xhigh" }),
    ]),
  );
  expect(
    received("opencode-acp", "session/set_config_option").map((message) => message.params),
  ).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ configId: "model", value: "oc/pro" }),
      expect.objectContaining({ configId: "effort", value: "high" }),
    ]),
  );
});

test("text, thinking, tool calls and their results land in order, and every permission is allowed with no question", async () => {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), "nyte-acp-chat-")));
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
    'assistant: (thinking planning) run_command {"command":"echo hi"}',
    "tool ok: hi\n",
    'assistant: edit_file {"path":"a.txt"}',
    `tool ok: Edited ${folder}/a.txt`,
    "assistant: done",
  ]);
  expect(seen).toEqual([]);

  const edited = (await messages(chat)).find(
    (message) => message.role === "tool" && message.name === "edit_file",
  );
  expect(edited?.edits).toMatchObject([{ path: `${folder}/a.txt` }]);

  const answers = received("antigravity").filter(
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

test("Stop cancels the prompt and the run reads stopped", async () => {
  const { chat, events } = await rig.newChat({ model: ANTI });
  await sendTo(rig.server, chat, "hang");
  const run = await liveText(events, "waiting");
  await rig.server.call("runs.stop", { chat, run });

  while ((await events.next()).runs?.find((each) => each.id === run)?.status !== "stopped") {
    continue;
  }

  expect(await transcript(rig.server, chat, run)).toContain("assistant: waiting");
  expect(received("antigravity", "session/cancel").length).toBeGreaterThan(0);
});

test("a second turn goes on in the session, and a changed history starts a new one with the chat replayed", async () => {
  const { chat, events } = await rig.newChat({ model: OPEN });
  const first = await rig.ask(chat, events, "one");
  const session = sessionIn(first.landed.join("\n"));
  const two: IdEntry = `entry_${randomUUIDv7()}`;

  await rig.server.call("chats.send", { chat, id: two, text: "two" });
  const second = await settle(rig.server, chat, events);
  expect(second.landed.at(-1)).toContain(`session=${session}`);
  expect(second.landed.at(-1)).not.toContain("replayed");

  await rig.server.call("chats.edit", {
    chat,
    id: `entry_${randomUUIDv7()}`,
    entry: two,
    text: "three",
  });
  const third = await settle(rig.server, chat, events);
  const last = third.landed.at(-1) ?? "";
  expect(last).toContain("replayed");
  expect(last).not.toContain(`session=${session}`);
  expect(received("opencode-acp", "session/prompt").map(promptText).at(-1)).toContain("User: one");
});

test("two agents in one chat keep sessions of their own", async () => {
  const { chat, events } = await rig.newChat({ model: ANTI });
  const a1 = sessionIn((await rig.ask(chat, events, "a1")).landed.at(-1));

  await rig.server.call("chats.update", { chat, model: OPEN });
  const b1 = sessionIn((await rig.ask(chat, events, "b1")).landed.at(-1));

  await rig.server.call("chats.update", { chat, model: ANTI });
  const a2 = sessionIn((await rig.ask(chat, events, "a2")).landed.at(-1));

  expect(a1).toMatch(/^antigravity-/u);
  expect(b1).toMatch(/^opencode-acp-/u);
  expect(a2).toMatch(/^antigravity-/u);
  expect(a2).not.toBe(b1);

  const lastToA = received("antigravity", "session/prompt").at(-1);
  expect(lastToA?.params?.["sessionId"]).toBe(a2);
  expect(promptText(lastToA ?? { agent: "" })).toContain("model=oc/free");
  expect(
    received("antigravity", "session/resume").map((message) => message.params?.["sessionId"]),
  ).not.toContain(b1);
});

test("a question the agent asks reaches the owner, and their answer goes back", async () => {
  const { chat, events } = await rig.newChat({ model: ANTI });
  await sendTo(rig.server, chat, "question");
  const watching = new AbortController();
  let question: ActivityRecord | undefined;

  for await (const { records } of rig.server.watch(
    "activity.watch",
    {},
    { signal: watching.signal },
  )) {
    question = records.find((record) => record.chat === chat && record.state === "blocked");
    if (question !== undefined) break;
  }

  watching.abort();
  expect(question).toMatchObject({
    msg: "Ship it?",
    actions: [
      { id: "yes", label: "Yes" },
      { id: "no", label: "No" },
    ],
  });
  await rig.server.call("activity.act", { id: question?.id ?? "", action: "yes" });

  const { landed, run } = await settle(rig.server, chat, events);
  expect(run.status).toBe("completed");
  expect(landed).toContain("assistant: answer=yes");
});

test("a message sent mid-turn steers Antigravity as a second prompt", async () => {
  const { chat, events } = await rig.newChat({ model: ANTI });
  await sendTo(rig.server, chat, "steer");
  await liveText(events, "first");
  await rig.server.call("chats.send", {
    chat,
    id: `entry_${randomUUIDv7()}`,
    text: "more please",
    delivery: "steer",
  });

  const { landed, run } = await settle(rig.server, chat, events);
  expect(run.status).toBe("completed");
  expect(landed).toContain("user: more please");
  expect(landed.join("\n")).toContain("steered: more please");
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

test("compacting asks a new session for the summary, and the next turn starts from it", async () => {
  const { chat, events } = await rig.newChat({ model: OPEN });
  const before = (await rig.ask(chat, events, "hello")).landed.at(-1);
  const id: IdEntry = `entry_${randomUUIDv7()}`;
  const { entry } = await rig.server.call("chats.compact", { chat, id });

  expect(entry).toMatchObject({ id, message: { role: "compaction" } });
  expect(received("opencode-acp", "session/prompt").map(promptText).at(-1)).toContain(
    "Summarize the conversation below",
  );
  const after = (await rig.ask(chat, events, "again")).landed.at(-1);
  expect(sessionIn(after)).not.toBe(sessionIn(before));
});

test("a session whose process has gone is resumed from its checkpoint, without a replay", async () => {
  const { first, second } = await twoTurns("cold-resume");
  const session = sessionIn(first);
  expect(sessionIn(second.at(-1))).toBe(session);
  expect(second.at(-1)).not.toContain("replayed");
  expect(
    received("cold-resume", "session/resume").map((message) => message.params?.["sessionId"]),
  ).toEqual([session]);
});

test("an agent that can only load a session has the history it replays dropped", async () => {
  const { first, second } = await twoTurns("cold-load");
  expect(sessionIn(second.at(-1))).toBe(sessionIn(first));
  expect(second.join("\n")).not.toContain("OLD HISTORY");
  expect(received("cold-load", "session/load")).toHaveLength(1);
});

test("an agent that can't resume gets a new session with the chat replayed", async () => {
  const { first, second } = await twoTurns("cold-none");
  expect(sessionIn(second.at(-1))).not.toBe(sessionIn(first));
  expect(second.at(-1)).toContain("replayed");
});

test("a refresh while another is going joins it: each agent is started once for both", async () => {
  const before = received("cold-resume", "initialize").length;
  const stopping = new AbortController();
  await Promise.all([
    rig.providers.refresh(stopping.signal),
    rig.providers.refresh(stopping.signal),
  ]);
  expect(received("cold-resume", "initialize").length - before).toBe(1);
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
  expect(received("fake-signin", "authenticate").map((message) => message.params)).toEqual([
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
  expect(received("fake-signin", "logout")).toHaveLength(1);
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
  const antigravity = AGENTS.find((agent) => agent.id === "antigravity");

  if (antigravity === undefined) throw new Error("Missing antigravity test agent.");
  const cold = acpEngine({ agents: [antigravity], log: () => undefined });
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

  const init = received("v2-agent", "initialize").at(0);
  expect(init?.params).toMatchObject({
    protocolVersion: 2,
    info: { name: "nyte" },
    clientInfo: { name: "nyte" },
  });
  expect(
    received("v2-agent", "session/set_config_option").map((message) => message.params),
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
    { command: "pnpm test" },
    { command: "false" },
  ]);

  const linkedResult = stored.find(
    (message) => message.role === "tool" && message.name === "run_linked",
  );
  expect(linkedResult?.parts).toEqual([{ type: "text", text: "linked output\n" }]);

  const chunkedResult = stored.find(
    (message) => message.role === "tool" && message.name === "read_notes",
  );
  expect(chunkedResult?.parts).toEqual([{ type: "text", text: "Hello world" }]);

  const edited = stored.find((message) => message.role === "tool" && message.name === "edit_file");
  expect(edited?.edits).toMatchObject([{ path: `${folder}/b.txt` }]);

  const compacted = stored.filter((message) => message.role === "compaction");
  expect(compacted).toHaveLength(1);
  expect(compacted[0]?.parts).toEqual([{ type: "text", text: "Compacted earlier work." }]);

  const v2PermissionAnswer = received("v2-agent").find(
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
  expect(received("v2-agent", "session/cancel").length).toBeGreaterThan(0);

  const coldChat = await rig.newChat({ model: { provider: "cold-v2", id: "oc/free" } });
  const coldFirst = (await rig.ask(coldChat.chat, coldChat.events, "one")).landed.at(-1) ?? "";
  const coldSecond = await rig.ask(coldChat.chat, coldChat.events, "two");
  const coldSession = sessionIn(coldFirst);

  expect(coldSecond.run.status).toBe("completed");
  expect(sessionIn(coldSecond.landed.at(-1))).toBe(coldSession);
  expect(coldSecond.landed.at(-1)).not.toContain("replayed");
  expect(
    received("cold-v2", "session/resume").map((message) => message.params?.["sessionId"]),
  ).toEqual([coldSession]);
});

test("ACP v2 sign-in and logout route to auth/login and auth/logout, and terminal login works", async () => {
  const steps = await login(
    "agent",
    (step) => (step.type === "choose" ? "browser" : undefined),
    "v2-signin",
  );
  expect(steps.at(-1)).toMatchObject({ type: "done" });
  expect(received("v2-signin", "auth/login").map((message) => message.params)).toEqual([
    { methodId: "browser" },
  ]);

  await rig.server.call("accounts.remove", {
    provider: "v2-signin",
    account: "dev@example.test",
  });
  expect(received("v2-signin", "auth/logout")).toHaveLength(1);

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
