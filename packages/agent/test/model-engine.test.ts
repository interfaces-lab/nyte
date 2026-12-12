import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import type { Message } from "@nyte-ai/ai/types";
import { extensionHost } from "@nyte-ai/sdk/server";
import type { Extension } from "@nyte-ai/sdk/server";
import { dial } from "@nyte-ai/sdk/server/node";
import { SERVER_START_MS, startServer } from "@nyte-ai/sdk/server/testing";
import type { TestServer } from "@nyte-ai/sdk/server/testing";
import { codemodeExtension } from "../src/extensions/codemode.ts";
import { followMcp } from "../src/extensions/mcp.ts";
import { modelEngine, runManager } from "../src/index.ts";
import type { AwakeClock } from "../src/loop.ts";
import { VERSION } from "../src/version.ts";
import { followNewChat, sendTo, settle } from "./chats.ts";
import { assistantMessage, fakeModel } from "./fake-model.ts";

function textOfLatest(transcript: readonly Message[]): string {
  const latest = transcript.at(-1);

  if (latest === undefined || latest.role === "assistant") return "";
  if (typeof latest.content === "string") return latest.content;

  return latest.content.map((part) => (part.type === "text" ? part.text : "")).join("");
}

const fake = fakeModel((transcript) => {
  const latest = transcript.at(-1);
  const said = textOfLatest(transcript);

  const instructions = transcript[0]?.role === "system" ? transcript[0].content : "";

  if (typeof instructions === "string" && instructions.startsWith("You are summarizing")) {
    return assistantMessage([{ type: "text", text: `A summary of: ${said.slice(0, 40)}` }]);
  }

  if (said === "too much" && transcript.length > 2) {
    return { ...assistantMessage([], "error"), errorMessage: "prompt is too long: 9 > 1" };
  }

  if (latest?.role === "toolResult") {
    return assistantMessage([{ type: "text", text: `The tool said: ${said.trim()}` }]);
  }

  if (said === "overloaded") {
    return { ...assistantMessage([], "error"), errorMessage: "529 overloaded" };
  }

  if (said === "break") {
    return { ...assistantMessage([], "error"), errorMessage: "The model refused the request." };
  }

  if (said.startsWith("both ")) {
    const [first = "", second = ""] = said.slice(5).split(" & ");

    return assistantMessage(
      [
        { type: "toolCall", id: `a_${said}`, name: "shell", arguments: { command: first } },
        { type: "toolCall", id: `b_${said}`, name: "shell", arguments: { command: second } },
      ],
      "toolUse",
    );
  }

  if (said === "screenshot") {
    return assistantMessage(
      [{ type: "toolCall", id: "call_shot", name: "mcp_shots_screenshot", arguments: {} }],
      "toolUse",
    );
  }

  if (said.startsWith("script ")) {
    return assistantMessage(
      [
        {
          type: "toolCall",
          id: "call_script",
          name: "codemode",
          arguments: { code: said.slice(7) },
        },
      ],
      "toolUse",
    );
  }

  if (said.startsWith("long ")) {
    return assistantMessage(
      [{ type: "toolCall", id: "call_cut", name: "shell", arguments: { command: "echo x" } }],
      "length",
    );
  }

  if (!said.startsWith("run ")) return assistantMessage([{ type: "text", text: `Echo: ${said}` }]);

  return assistantMessage(
    [
      { type: "thinking", thinking: "A command.", thinkingSignature: "sig-1" },
      { type: "text", text: "Running it." },
      { type: "toolCall", id: "call_a", name: "shell", arguments: { command: said.slice(4) } },
    ],
    "toolUse",
  );
});

const slept: number[] = [];
const clock = { now: 0, holding: false, slept };

const fakeClock: AwakeClock = {
  now: () => clock.now,
  async sleep(ms, signal) {
    if (clock.holding) {
      await new Promise((_, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      });
    }
    clock.slept.push(ms);
    clock.now += ms;
  },
};

const stopping = new AbortController();

let rig: TestServer;

let managed: Promise<void>;

let hosted: Promise<void>;

let followed: Promise<void>;

const secretWord: Extension = {
  manifest: {
    name: "secret_word",
    tools: [
      {
        name: "secret_word",
        description: "Tell the secret word.",
        input: { type: "object" },
        exposure: "code",
      },
    ],
  },
  tool: async () => ({ output: "swordfish" }),
};

beforeAll(async () => {
  rig = await startServer();
  await rig.server.call("models.set_default", { model: { provider: "fake", id: "fake-1" } });

  const host = extensionHost([codemodeExtension(new Map()), secretWord]);
  const worker = dial(rig.engineSocket, { extension: host.service });

  hosted = host.register(worker, stopping.signal).finally(() => worker.close());
  followed = followMcp(worker, host, VERSION, stopping.signal).catch(() => undefined);

  managed = runManager({
    socket: rig.engineSocket,
    engines: [
      modelEngine({
        models: fake.models,
        clock: fakeClock,
      }),
    ],
    version: VERSION,
    signal: stopping.signal,
    log: () => undefined,
  });
}, SERVER_START_MS);

afterAll(async () => {
  stopping.abort();
  await managed;
  await hosted;
  await followed;
  await rig.stop();
});

test("the model's tool call runs on the server, and a later run replays the chat to the model", async () => {
  const { chat, events } = await followNewChat(rig.server, stopping.signal);

  await sendTo(rig.server, chat, "run echo hi");

  const first = await settle(rig.server, chat, events);

  expect(first.run).toMatchObject({ status: "completed" });

  expect(first.landed).toEqual([
    "user: run echo hi",
    'assistant: (thinking A command.) Running it. shell {"command":"echo hi"}',
    "tool ok: hi\n",
    "assistant: The tool said: hi",
  ]);

  const { chat: header, runs } = await rig.server.call("chats.read", { chat });

  expect((runs ?? []).find((run) => run.id === first.run.id)?.usage).toEqual({
    input: 240,
    output: 60,
    cache_read: 80,
    cache_write: 20,
    cost: 0.004,
  });
  expect(header?.context).toBe(200);

  await sendTo(rig.server, chat, "thanks");

  const second = await settle(rig.server, chat, events);

  expect(second.landed).toEqual(["user: thanks", "assistant: Echo: thanks"]);

  const replayed = fake.transcripts.at(-1) ?? [];

  expect(replayed.map((message) => message.role)).toEqual([
    "system",
    "user",
    "assistant",
    "toolResult",
    "assistant",
    "user",
  ]);

  expect(replayed[0]).toMatchObject({
    toolsAdded: expect.arrayContaining([
      expect.objectContaining({ name: "shell" }),
      expect.objectContaining({
        name: "read",
        parameters: expect.objectContaining({ required: ["path"] }),
      }),
      expect.objectContaining({ name: "list" }),
    ]),
  });

  expect(replayed[2]).toMatchObject({
    provider: "fake",
    api: "fake-api",
    model: "fake-1",
    stopReason: "toolUse",
    content: [
      { type: "thinking", thinking: "A command.", thinkingSignature: "sig-1" },
      { type: "text", text: "Running it." },
      { type: "toolCall", id: "call_a", name: "shell", arguments: { command: "echo hi" } },
    ],
  });

  expect(replayed[3]).toMatchObject({ toolCallId: "call_a", toolName: "shell", isError: false });
});

test("a response that fails ends the run failed with the provider's reason", async () => {
  const { chat, events } = await followNewChat(rig.server, stopping.signal);

  await sendTo(rig.server, chat, "break");

  const { run } = await settle(rig.server, chat, events);

  expect(run).toMatchObject({ status: "failed", error: "The model refused the request." });
});

test("a provider that stays overloaded is retried for five awake minutes, then the run fails", async () => {
  const { chat, events } = await followNewChat(rig.server, stopping.signal);

  clock.slept.length = 0;
  await sendTo(rig.server, chat, "overloaded");

  const { run } = await settle(rig.server, chat, events);

  expect(run).toMatchObject({ status: "failed", error: "529 overloaded" });
  expect(clock.slept).toEqual([2000, 4000, 8000, 16_000, 32_000, 60_000, 60_000, 60_000]);
});

test("a retry shows on the chat while it waits, and Stop ends the wait at once", async () => {
  const { chat, events } = await followNewChat(rig.server, stopping.signal);

  clock.holding = true;

  try {
    const sent = Date.now();

    await sendTo(rig.server, chat, "overloaded");

    let change = await events.next();

    while (change.runs.at(-1)?.retry === undefined) change = await events.next();

    expect(change.runs.at(-1)?.retry).toMatchObject({ attempt: 1, reason: "529 overloaded" });
    expect(Date.parse(change.runs.at(-1)?.retry?.until ?? "")).toBeGreaterThanOrEqual(sent + 2000);

    await rig.server.call("runs.stop", { chat, run: change.live?.run ?? "run_" });

    while (change.runs.at(-1)?.status !== "stopped") change = await events.next();
  } finally {
    clock.holding = false;
  }
});

test("a response's tool calls run side by side on the server", async () => {
  const gate = join(mkdtempSync(join(tmpdir(), "nyte-agent-")), "gate");

  execFileSync("mkfifo", [gate]);

  const { chat, events } = await followNewChat(rig.server, stopping.signal);

  await sendTo(rig.server, chat, `both cat '${gate}' & echo open > '${gate}'`);

  const { landed, run } = await settle(rig.server, chat, events);

  expect(run).toMatchObject({ status: "completed" });
  expect(landed).toContain("tool ok: open\n");
  expect(landed.filter((line) => line.startsWith("tool ok: "))).toHaveLength(2);
});

test("a call in a response cut off at its output limit is refused, not run", async () => {
  const { chat, events } = await followNewChat(rig.server, stopping.signal);

  await sendTo(rig.server, chat, "long edit");

  const { landed, run } = await settle(rig.server, chat, events);

  expect(run).toMatchObject({ status: "completed" });
  expect(landed.find((line) => line.startsWith("tool "))).toMatch(
    /^tool error: This call was not run/u,
  );
});

test("a run is answered with the chat's own model and thinking level", async () => {
  const thinking = await followNewChat(rig.server, stopping.signal, { thinking: "high" });

  await sendTo(rig.server, thinking.chat, "hello");
  expect((await settle(rig.server, thinking.chat, thinking.events)).run).toMatchObject({
    status: "completed",
  });
  expect(fake.reasoning.at(-1)).toBe("high");

  const unknown = await followNewChat(rig.server, stopping.signal, {
    model: { provider: "fake", id: "gone-1" },
  });

  await sendTo(rig.server, unknown.chat, "hello");

  expect((await settle(rig.server, unknown.chat, unknown.events)).run).toMatchObject({
    status: "failed",
    error: "The model fake/gone-1 isn't in the catalog. Choose another, then send again.",
  });
});

test("a chat that has outgrown its model is summarized, and later runs start from the summary", async () => {
  const { chat, events } = await followNewChat(rig.server, stopping.signal);

  await sendTo(rig.server, chat, "hello");
  await settle(rig.server, chat, events);
  await sendTo(rig.server, chat, "too much");

  const { landed, run } = await settle(rig.server, chat, events);

  expect(run).toMatchObject({ status: "completed" });

  expect(landed).toHaveLength(3);
  expect(landed[1]).toMatch(/^compaction: A summary of: User: hello/u);
  expect(landed[2]).toMatch(/^assistant: Echo: The conversation before this point was summarized/u);

  await sendTo(rig.server, chat, "and now");
  await settle(rig.server, chat, events);

  expect((fake.transcripts.at(-1) ?? []).map((message) => message.role)).toEqual([
    "system",
    "user",
    "assistant",
    "user",
  ]);
});

test("a code tool isn't offered to the model, and a script it writes calls it", async () => {
  await expect
    .poll(async () => (await rig.server.call("tools.list", {})).tools.map((tool) => tool.name))
    .toEqual(expect.arrayContaining(["codemode", "secret_word"]));

  const { chat, events } = await followNewChat(rig.server, stopping.signal);

  await sendTo(rig.server, chat, "script return await tools.secret_word({})");

  const ran = await settle(rig.server, chat, events);

  expect(ran.landed).toEqual([
    "user: script return await tools.secret_word({})",
    'assistant: codemode {"code":"return await tools.secret_word({})"}',
    "tool ok: swordfish",
    "assistant: The tool said: swordfish",
  ]);

  const offered = fake.transcripts.at(-1)?.[0];
  const names =
    offered !== undefined && "toolsAdded" in offered
      ? (offered.toolsAdded ?? []).map((tool) => tool.name)
      : [];

  expect(names).toContain("codemode");
  expect(names).not.toContain("secret_word");
});

test("a side chat's model is told the chat beside it and offered only the tools that read", async () => {
  const main = await followNewChat(rig.server, stopping.signal);

  await sendTo(rig.server, main.chat, "plan the move");
  await settle(rig.server, main.chat, main.events);

  const side = await followNewChat(rig.server, stopping.signal, { side_of: main.chat });

  await sendTo(rig.server, side.chat, "why move?");
  expect((await settle(rig.server, side.chat, side.events)).landed).toEqual([
    "user: why move?",
    "assistant: Echo: why move?",
  ]);

  const system = fake.transcripts.at(-1)?.[0];
  const told = system?.role === "system" ? system.content : "";
  const names =
    system !== undefined && "toolsAdded" in system
      ? (system.toolsAdded ?? []).map((tool) => tool.name)
      : [];

  expect(told).toContain("<0030-side-chat>");
  expect(told).toContain("User: plan the move\n\nAssistant: Echo: plan the move");
  expect(names).toEqual(expect.arrayContaining(["read", "list", "codemode"]));
  expect(names).not.toContain("shell");
  expect(names).not.toContain("edit");
});

test("an image an MCP tool returns reaches the model as an image, and again when the chat is replayed", async () => {
  const shot =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

  await rig.server.call("mcp.add", {
    name: "shots",
    command: process.execPath,
    args: [join(import.meta.dirname, "fixtures", "image-mcp-server.mjs")],
    exposure: "direct",
  });
  await expect
    .poll(async () => (await rig.server.call("tools.list", {})).tools.map((tool) => tool.name))
    .toContain("mcp_shots_screenshot");

  const { chat, events } = await followNewChat(rig.server, stopping.signal);

  await sendTo(rig.server, chat, "screenshot");

  const ran = await settle(rig.server, chat, events);

  expect(ran.landed).toEqual([
    "user: screenshot",
    "assistant: mcp_shots_screenshot {}",
    "tool ok: Took it.",
    "assistant: The tool said: Took it.",
  ]);

  const seen = {
    role: "toolResult",
    toolCallId: "call_shot",
    content: [
      { type: "text", text: "Took it." },
      { type: "image", data: shot, mimeType: "image/png" },
    ],
  };

  expect(fake.transcripts.at(-1)?.at(-1)).toMatchObject(seen);

  await sendTo(rig.server, chat, "thanks");
  await settle(rig.server, chat, events);

  expect(fake.transcripts.at(-1)?.find((message) => message.role === "toolResult")).toMatchObject(
    seen,
  );
});
