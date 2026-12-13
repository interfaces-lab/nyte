#!/usr/bin/env node

import { appendFileSync, existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";

const args = process.argv.slice(2);
const log = (record) => {
  if (process.env.FAKE_PI_LOG !== undefined) {
    appendFileSync(process.env.FAKE_PI_LOG, `${JSON.stringify(record)}\n`);
  }
};

if (args[0] === "auth" && args[1] === "check") {
  const provider = args[args.indexOf("--provider") + 1];
  const out = process.env.FAKE_PI_SIGNED_OUT === "1";

  console.log(
    JSON.stringify(
      out
        ? { status: "invalid", provider, reason: "invalid_state" }
        : { status: "ready", provider, authType: "oauth" },
    ),
  );
  process.exit(out ? 2 : 0);
}

log({
  argv: args,
  tools: process.env.NYTE_TOOLS_URL,
  token: process.env.NYTE_TOOLS_TOKEN !== undefined,
});

const MODELS = [
  {
    id: "small",
    name: "Fake Small",
    provider: "fake",
    reasoning: true,
    input: ["text", "image"],
    contextWindow: 200_000,
    maxTokens: 64_000,
    thinkingLevelMap: { xhigh: "xhigh" },
  },
  {
    id: "org/large",
    name: "Fake Large",
    provider: "fake",
    reasoning: false,
    input: ["text"],
    contextWindow: 100_000,
    maxTokens: 8000,
  },
];

const sessionId = args.includes("--session-id")
  ? args[args.indexOf("--session-id") + 1]
  : undefined;
const sessionFile =
  sessionId === undefined || process.env.FAKE_PI_SESSIONS === undefined
    ? undefined
    : join(process.env.FAKE_PI_SESSIONS, sessionId);
let model = MODELS[0];
let level = "medium";
let uiNext = 0;
const uiWaiting = new Map();
let steered;
let aborted;

const send = (record) => process.stdout.write(`${JSON.stringify(record)}\n`);
const respond = (id, command, data, error) =>
  send(
    error === undefined
      ? { id, type: "response", command, success: true, data }
      : { id, type: "response", command, success: false, error },
  );
const usage = {
  input: 20,
  output: 10,
  cacheRead: 5,
  cacheWrite: 1,
  totalTokens: 36,
  cost: { total: 0.002 },
};
const ui = (request) =>
  new Promise((resolve) => {
    const id = `ui-${++uiNext}`;

    uiWaiting.set(id, resolve);
    send({ type: "extension_ui_request", id, ...request });
  });

function message(parts, extra = {}) {
  send({ type: "message_start", message: { role: "assistant", content: [] } });
  for (const [kind, delta] of parts) {
    send({
      type: "message_update",
      usage,
      assistantMessageEvent: { type: `${kind}_delta`, contentIndex: 0, delta },
    });
  }
  send({
    type: "message_end",
    message: {
      role: "assistant",
      content: parts.map(([kind, text]) =>
        kind === "text" ? { type: "text", text } : { type: "thinking", thinking: text },
      ),
      usage,
      stopReason: "stop",
      ...extra,
    },
  });
}

function toolCall(id, command) {
  send({ type: "message_start", message: { role: "assistant", content: [] } });
  send({
    type: "message_update",
    usage,
    assistantMessageEvent: { type: "toolcall_start", contentIndex: 0, id, toolName: "bash" },
  });
  send({
    type: "message_update",
    usage,
    assistantMessageEvent: {
      type: "toolcall_end",
      contentIndex: 0,
      toolCall: { type: "toolCall", id, name: "bash", arguments: { command } },
    },
  });
  send({
    type: "message_end",
    message: { role: "assistant", content: [], usage, stopReason: "toolUse" },
  });
  send({ type: "tool_execution_start", toolCallId: id, toolName: "bash", args: { command } });
}

const toolEnd = (id, text, isError) =>
  send({
    type: "tool_execution_end",
    toolCallId: id,
    toolName: "bash",
    result: { content: [{ type: "text", text }], details: {} },
    isError,
  });

function settle(wasAborted = false) {
  send({ type: "agent_end", messages: [], willRetry: false });
  send({ type: "agent_settled", aborted: wasAborted });
  if (sessionFile !== undefined) writeFileSync(sessionFile, "answered");
}

async function run(text) {
  send({ type: "agent_start" });
  send({ type: "turn_start" });

  if (text === "fail") {
    send({ type: "message_start", message: { role: "assistant", content: [] } });
    send({
      type: "message_end",
      message: {
        role: "assistant",
        content: [],
        usage,
        stopReason: "error",
        errorMessage: "OAuth refresh failed for fake: Refresh token expired\n    at stack",
      },
    });
    settle();

    return;
  }

  if (text.includes("hold")) {
    toolCall("call-hold", "hold");
    const steer = await new Promise((resolve) => (steered = resolve));

    toolEnd("call-hold", "held\n", false);
    message([["text", `Answered: ${steer}`]]);
    settle();

    return;
  }

  if (text.includes("sleep")) {
    toolCall("call-sleep", "sleep 60");
    await new Promise((resolve) => (aborted = resolve));
    toolEnd("call-sleep", "Aborted", true);
    send({ type: "message_start", message: { role: "assistant", content: [] } });
    send({
      type: "message_end",
      message: { role: "assistant", content: [], usage, stopReason: "aborted" },
    });
    settle(true);

    return;
  }

  if (text.includes("ask")) {
    const answer = await ui({ method: "select", title: "Pick a color", options: ["Red", "Blue"] });

    message([["text", `You chose ${answer.value ?? "nothing"}`]]);
    settle();

    return;
  }

  message([
    ["thinking", "Let me run it."],
    ["text", "Running it."],
  ]);
  toolCall("call-echo", "echo hi");
  const permission = await ui({
    method: "confirm",
    title: "Allow this command?",
    message: "echo hi",
  });

  if (permission.confirmed === true) {
    send({
      type: "tool_execution_update",
      toolCallId: "call-echo",
      toolName: "bash",
      args: { command: "echo hi" },
      partialResult: { content: [{ type: "text", text: "h" }], details: {} },
    });
    toolEnd("call-echo", "hi\n", false);
  } else {
    toolEnd("call-echo", "Blocked by user", true);
  }

  message([["text", `Answered: ${text}`]]);
  settle();
}

const commands = {
  get_available_models: () => ({ models: process.env.FAKE_PI_NO_MODELS === "1" ? [] : MODELS }),
  get_state: () => ({
    model,
    thinkingLevel: level,
    isStreaming: false,
    sessionId,
    messageCount: sessionFile !== undefined && existsSync(sessionFile) ? 2 : 0,
  }),
  set_model: ({ provider, modelId }) => {
    const found = MODELS.find((offered) => offered.provider === provider && offered.id === modelId);

    if (found === undefined) throw new Error(`Model not found: ${provider}/${modelId}`);
    model = found;

    return found;
  },
  get_available_thinking_levels: () => ({
    levels: model.reasoning ? ["off", "minimal", "low", "medium", "high", "xhigh"] : ["off"],
  }),
  set_thinking_level: ({ level: wanted }) => {
    level = wanted;
  },
  steer: ({ message: text }) => {
    if (steered === undefined) throw new Error("The agent isn't running.");
    steered(text);
    steered = undefined;

    return { disposition: "queued" };
  },
  abort: () => {
    aborted?.();
    aborted = undefined;
  },
};

createInterface({ input: process.stdin }).on("line", (line) => {
  if (line.trim() === "") return;
  const record = JSON.parse(line);

  log(record);

  if (record.type === "extension_ui_response") {
    uiWaiting.get(record.id)?.(record);
    uiWaiting.delete(record.id);

    return;
  }

  if (record.type === "prompt") {
    respond(record.id, "prompt", { disposition: "started" });
    void run(record.message.split("\n").at(-1));

    return;
  }

  const handler = commands[record.type];

  if (handler === undefined) {
    respond(record.id, record.type, undefined, `Unknown command: ${record.type}`);

    return;
  }

  try {
    respond(record.id, record.type, handler(record));
  } catch (error) {
    respond(record.id, record.type, undefined, error.message);
  }
});
