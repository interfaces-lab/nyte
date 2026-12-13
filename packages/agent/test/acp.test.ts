import { randomUUIDv7 } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, test } from "vitest";
import type {
  ActivityRecord,
  ChatsMessage,
  ChatsTurn,
  IdChat,
  IdEntry,
  ModelsProvider,
  ModelsStep,
  StoreModel,
  StoreThinking,
} from "@nyte-ai/sdk/server";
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
    { FAKE_ACP_MODELS: "session", FAKE_ACP_STEER: "prompt", FAKE_ACP_PERMISSION: "1" },
    ANTIGRAVITY,
  ),
  fake(
    "opencode-acp",
    "OpenCode",
    { FAKE_ACP_MODELS: "config", FAKE_ACP_PERMISSION: "1" },
    OPENCODE,
  ),
  { id: "fake-missing", name: "Missing", command: "nyte-no-such-agent-here", args: ["acp"] },
  fake("fake-broken", "Broken", { FAKE_ACP_INIT: "fail" }),
  fake("fake-signin", "Signin", { FAKE_ACP_AUTH: AUTH }, { pasteLogin: ["terminal-login"] }),
  fake("fake-silent", "Silent", {}, { idleTimeoutMs: 300 }),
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

let rig: Rig;

let listed: ModelsProvider[];

const engineLog: string[] = [];

beforeAll(async () => {
  rig = await startRig((link) => [
    acpEngine({ link, agents: AGENTS, log: (line) => engineLog.push(line) }),
  ]);
  listed = await rig.published(
    (providers) =>
      ["antigravity", "opencode-acp", "fake-signin", "fake-silent"].every((id) =>
        providers.some((provider) => provider.id === id),
      ) && rig.providers.published().problems !== undefined,
  );
}, SERVER_START_MS);

afterAll(async () => {
  await rig.stop();
});

function newChat(
  model: StoreModel,
  extra: { folder?: string; thinking?: StoreThinking; tools?: ["read"] } = {},
) {
  return rig.newChat({ model, ...extra });
}

const ANTI: StoreModel = { provider: "antigravity", id: "m-fast" };

const OPEN: StoreModel = { provider: "opencode-acp", id: "oc/free" };

async function liveText(events: Events, text: string): Promise<string> {
  for (;;) {
    const event = await events.next();
    const run = event.runs?.at(-1);
    const shows = event.live?.items.some(
      (item) => item.kind === "text" && item.text?.includes(text),
    );

    if (shows === true && run !== undefined) return run.id;
  }
}

async function messages(chat: IdChat): Promise<ChatsMessage[]> {
  const read = await rig.server.call("chats.read", { chat });
  const turns: ChatsTurn[] = read.turns ?? [];
  const found: ChatsMessage[] = [];

  for (const turn of turns) {
    const work = await rig.server.call("work.list", { chat, turn: turn.id });

    for (const step of work.steps ?? []) {
      for (const entry of [step.entry, step.result]) {
        if (entry !== undefined) {
          found.push((await rig.server.call("entries.read", { chat, entry })).entry.message);
        }
      }
    }
  }

  return found;
}

test("only agents whose launch works are listed, with models from the session's models or its config options", () => {
  expect(listed.map((provider) => provider.id)).toEqual([
    "antigravity",
    "opencode-acp",
    "fake-signin",
    "fake-silent",
  ]);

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

  const opencode = listed.find((provider) => provider.id === "opencode-acp");

  expect(opencode?.models).toEqual([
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

  const { problems } = rig.providers.published();

  expect(problems).toEqual([
    { provider: "fake-broken", message: expect.stringContaining("this build is broken") },
  ]);
  expect(engineLog.some((line) => line.includes("nyte-no-such-agent-here"))).toBe(true);
});

test("every listed model does a turn, with the nearest thinking level it offers applied", async () => {
  const asked: [StoreModel, StoreThinking | undefined, string][] = [];

  for (const provider of listed.filter(
    (each) => each.id === "antigravity" || each.id === "opencode-acp",
  )) {
    for (const model of provider.models) {
      const wanted = model.thinking?.at(-1);

      asked.push([
        { provider: provider.id, id: model.id },
        wanted,
        wanted === "off" ? "none" : (wanted ?? "default"),
      ]);
    }
  }

  asked.push([ANTI, "xhigh", "high"]);

  for (const [model, thinking, expected] of asked) {
    const { chat, events } = await newChat(model, { thinking });
    const { landed, run } = await rig.ask(chat, events, "hello");

    expect(run.status).toBe("completed");
    expect(landed[1]).toMatch(
      new RegExp(
        `^assistant: \\(thinking thinking about it\\) model=${model.id} thinking=${expected} session=${model.provider}-`,
        "u",
      ),
    );
  }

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
  const { chat, events } = await newChat(ANTI, { folder });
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

test("a chat that permits only some tools is refused", async () => {
  const { chat, events } = await newChat(ANTI, { tools: ["read"] });
  const { run } = await rig.ask(chat, events, "hello");

  expect(run).toMatchObject({
    status: "failed",
    error: expect.stringContaining("Antigravity runs its own tools"),
  });
});

test("Stop cancels the prompt and the run reads stopped", async () => {
  const { chat, events } = await newChat(ANTI);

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
  const { chat, events } = await newChat(OPEN);
  const first = await rig.ask(chat, events, "one");
  const session = /session=(\S+)/u.exec(first.landed.join("\n"))?.[1];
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
  const { chat, events } = await newChat(ANTI);
  const sessionIn = (line: string | undefined): string =>
    /session=(\S+)/u.exec(line ?? "")?.[1] ?? "";

  const a1 = sessionIn((await rig.ask(chat, events, "a1")).landed.at(-1));

  await rig.server.call("chats.update", { chat, model: OPEN });
  const b1 = sessionIn((await rig.ask(chat, events, "b1")).landed.at(-1));

  await rig.server.call("chats.update", { chat, model: ANTI });
  const again = (await rig.ask(chat, events, "a2")).landed.at(-1) ?? "";
  const a2 = sessionIn(again);

  expect(a1).toMatch(/^antigravity-/u);
  expect(b1).toMatch(/^opencode-acp-/u);
  expect(a2).toMatch(/^antigravity-/u);
  expect(a2).not.toBe(b1);

  const antigravityPrompts = received("antigravity", "session/prompt");
  const opencodePrompts = received("opencode-acp", "session/prompt");

  expect(
    antigravityPrompts.every((message) =>
      String(message.params?.["sessionId"]).startsWith("antigravity-"),
    ),
  ).toBe(true);
  expect(
    opencodePrompts.every((message) =>
      String(message.params?.["sessionId"]).startsWith("opencode-acp-"),
    ),
  ).toBe(true);

  const lastToA = antigravityPrompts.at(-1);

  expect(lastToA?.params?.["sessionId"]).toBe(a2);
  expect(promptText(lastToA ?? { agent: "" })).toContain("model=oc/free");
  expect(
    received("antigravity", "session/resume").map((message) => message.params?.["sessionId"]),
  ).not.toContain(b1);
});

test("a question the agent asks reaches the owner, and their answer goes back", async () => {
  const { chat, events } = await newChat(ANTI);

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
  const { chat, events } = await newChat(ANTI);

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
  const { chat, events } = await newChat(ANTI);
  const { landed, run } = await rig.ask(chat, events, "refuse");

  expect(run).toMatchObject({ status: "failed", error: "Antigravity refused to answer this." });
  expect(landed).toContain("assistant: no");
});

test("an agent that dies mid-turn fails the turn with what it said", async () => {
  const { chat, events } = await newChat(ANTI);
  const { run } = await rig.ask(chat, events, "die");

  expect(run).toMatchObject({
    status: "failed",
    error: expect.stringContaining("crashed mid-turn"),
  });
});

test("an agent that sends nothing for too long fails the turn", async () => {
  const { chat, events } = await newChat({ provider: "fake-silent", id: "m-fast" });
  const { run } = await rig.ask(chat, events, "silent");

  expect(run).toMatchObject({
    status: "failed",
    error: expect.stringContaining("Silent sent nothing for 0 seconds"),
  });
});

test("compacting asks a new session for the summary, and the next turn starts from it", async () => {
  const { chat, events } = await newChat(OPEN);
  const before = (await rig.ask(chat, events, "hello")).landed.at(-1) ?? "";
  const id: IdEntry = `entry_${randomUUIDv7()}`;
  const { entry } = await rig.server.call("chats.compact", { chat, id });

  expect(entry).toMatchObject({ id, message: { role: "compaction" } });
  expect(received("opencode-acp", "session/prompt").map(promptText).at(-1)).toContain(
    "Summarize the conversation",
  );

  const after = (await rig.ask(chat, events, "again")).landed.at(-1) ?? "";
  const sessionIn = (line: string): string | undefined => /session=(\S+)/u.exec(line)?.[1];

  expect(sessionIn(after)).not.toBe(sessionIn(before));
});

async function login(
  method: string,
  answers: (step: ModelsStep) => string | undefined,
): Promise<ModelsStep[]> {
  const id = `login_${randomUUIDv7()}`;
  const steps: ModelsStep[] = [];

  for await (const step of rig.server.watch("accounts.login", {
    id,
    provider: "fake-signin",
    method,
    browser: "host",
  })) {
    steps.push(step);
    const answer = answers(step);

    if (answer !== undefined) await rig.server.call("accounts.answer", { id, value: answer });
  }

  return steps;
}

function signin(): ModelsProvider | undefined {
  return rig.providers.published().providers.find((provider) => provider.id === "fake-signin");
}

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
