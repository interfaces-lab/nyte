#!/usr/bin/env node

import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";

const log = process.env.FAKE_CODEX_LOG;
const waiting = new Map();
const threads = new Map();
let nextRequest = 0;
let experimental = false;
let steered;
let interrupted;
let turns = 0;

const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
const notify = (method, params) => send({ method, params });
const ask = (method, params) =>
  new Promise((resolve) => {
    const id = nextRequest++;

    waiting.set(id, resolve);
    send({ id, method, params });
  });

const MODELS = [
  [
    {
      id: "fake-mini",
      model: "fake-mini",
      displayName: "Fake Mini",
      description: "Small.",
      hidden: false,
      supportedReasoningEfforts: [
        { reasoningEffort: "low", description: "" },
        { reasoningEffort: "medium", description: "" },
        { reasoningEffort: "high", description: "" },
      ],
      defaultReasoningEffort: "low",
      inputModalities: ["text", "image"],
      isDefault: true,
    },
  ],
  [
    {
      id: "fake-max",
      model: "fake-max",
      displayName: "Fake Max",
      description: "Large.",
      hidden: false,
      supportedReasoningEfforts: [
        { reasoningEffort: "low", description: "" },
        { reasoningEffort: "xhigh", description: "" },
        { reasoningEffort: "ultra", description: "" },
      ],
      defaultReasoningEffort: "xhigh",
      inputModalities: ["text"],
      isDefault: false,
    },
    {
      id: "fake-hidden",
      model: "fake-hidden",
      displayName: "Hidden",
      description: "",
      hidden: true,
      supportedReasoningEfforts: [],
      defaultReasoningEffort: "low",
      inputModalities: ["text"],
      isDefault: false,
    },
  ],
];

function item(threadId, turnId, kind, value) {
  notify(`item/${kind}`, { threadId, turnId, item: value });
}

function say(threadId, turnId, id, text) {
  item(threadId, turnId, "started", { type: "agentMessage", id, text: "", phase: "final_answer" });
  notify("item/agentMessage/delta", { threadId, turnId, itemId: id, delta: text });
  item(threadId, turnId, "completed", { type: "agentMessage", id, text, phase: "final_answer" });
}

function command(threadId, turnId, id, line) {
  const value = {
    type: "commandExecution",
    id,
    command: `/bin/zsh -lc '${line}'`,
    cwd: threads.get(threadId).cwd,
    status: "inProgress",
    commandActions: [],
    aggregatedOutput: null,
    exitCode: null,
  };

  item(threadId, turnId, "started", value);

  return (output, status, exitCode) => {
    if (output !== "") {
      notify("item/commandExecution/outputDelta", { threadId, turnId, itemId: id, delta: output });
    }
    item(threadId, turnId, "completed", { ...value, status, aggregatedOutput: output, exitCode });
  };
}

function usage(threadId, turnId) {
  const last = {
    totalTokens: 30,
    inputTokens: 20,
    cachedInputTokens: 5,
    cacheWriteInputTokens: 1,
    outputTokens: 10,
    reasoningOutputTokens: 2,
  };

  notify("thread/tokenUsage/updated", {
    threadId,
    turnId,
    tokenUsage: { total: last, last, modelContextWindow: 400_000 },
  });
}

function complete(threadId, turnId, status, error = null) {
  notify("turn/completed", { threadId, turn: { id: turnId, items: [], status, error } });
}

async function runTurn(threadId, turnId, text) {
  const n = ++turns;

  notify("turn/started", { threadId, turn: { id: turnId, items: [], status: "inProgress" } });

  if (text === "fail") {
    complete(threadId, turnId, "failed", {
      message: "You've hit your usage limit.",
      codexErrorInfo: "usageLimitExceeded",
    });

    return;
  }

  if (text.includes("hold")) {
    const done = command(threadId, turnId, `exec-hold-${n}`, "hold");
    const steer = await new Promise((resolve) => (steered = resolve));

    done("held\n", "completed", 0);
    say(threadId, turnId, `msg-${n}-steer`, `Answered: ${steer}`);
    usage(threadId, turnId);
    complete(threadId, turnId, "completed");

    return;
  }

  if (text.includes("sleep")) {
    const done = command(threadId, turnId, `exec-sleep-${n}`, "sleep 60");

    await new Promise((resolve) => (interrupted = resolve));
    done("", "failed", null);
    complete(threadId, turnId, "interrupted");

    return;
  }

  if (text.includes("ask")) {
    const answer = await ask("item/tool/requestUserInput", {
      threadId,
      turnId,
      itemId: `input-${n}`,
      isBlocking: true,
      autoResolutionMs: null,
      questions: [
        {
          id: "color",
          header: "Color",
          question: "Red or blue?",
          isOther: false,
          isSecret: false,
          options: [
            { label: "Red", description: "" },
            { label: "Blue", description: "" },
          ],
        },
      ],
    });

    say(threadId, turnId, `msg-${n}-asked`, `You chose ${answer.answers.color.answers.join(",")}`);
    complete(threadId, turnId, "completed");

    return;
  }

  item(threadId, turnId, "started", { type: "reasoning", id: `rs-${n}`, summary: [], content: [] });
  notify("item/reasoning/summaryTextDelta", {
    threadId,
    turnId,
    itemId: `rs-${n}`,
    delta: "Let me run it.",
    summaryIndex: 0,
  });
  item(threadId, turnId, "completed", {
    type: "reasoning",
    id: `rs-${n}`,
    summary: ["Let me run it."],
    content: [],
  });
  say(threadId, turnId, `msg-${n}-a`, "Running it.");

  const done = command(threadId, turnId, `exec-${n}`, "echo hi");
  const approval = await ask("item/commandExecution/requestApproval", {
    kind: "command",
    threadId,
    turnId,
    itemId: `exec-${n}`,
    startedAtMs: Date.now(),
    environmentId: null,
    reason: "Codex wants to run a command it deems dangerous.",
    command: "echo hi",
  });

  if (approval.decision === "accept") done("hi\n", "completed", 0);
  else done("", "declined", null);

  await ask("mcpServer/elicitation/request", {
    threadId,
    turnId,
    serverName: "nyte",
    environmentId: null,
    mode: "form",
    _meta: { codex_approval_kind: "mcp_tool_call", tool_name: "delegate", tool_params: {} },
    message: "Allow the nyte MCP server to run tool delegate?",
    requestedSchema: { type: "object", properties: {} },
  });

  say(threadId, turnId, `msg-${n}-b`, `Answered: ${text}`);
  usage(threadId, turnId);
  complete(threadId, turnId, "completed");
}

function threadStarted(params, id) {
  if (params.approvalPolicy?.granular !== undefined && !experimental) {
    return {
      error: {
        code: -32_600,
        message: "askForApproval.granular requires experimentalApi capability",
      },
    };
  }

  threads.set(id, { cwd: params.cwd });
  notify("thread/started", { thread: { id } });

  return { result: { thread: { id, cwd: params.cwd }, model: params.model, cwd: params.cwd } };
}

function handle(message) {
  const { id, method, params } = message;

  switch (method) {
    case "initialize":
      experimental = params.capabilities?.experimentalApi === true;

      return {
        result: {
          userAgent: "fake-codex",
          codexHome: "/tmp",
          platformFamily: "unix",
          platformOs: "macos",
        },
      };
    case "account/read":
      return process.env.FAKE_CODEX_SIGNED_OUT === "1"
        ? { result: { account: null, requiresOpenaiAuth: true } }
        : {
            result: {
              account: { type: "chatgpt", email: "a@b.c", planType: "plus" },
              requiresOpenaiAuth: true,
            },
          };
    case "model/list":
      return params.cursor === "page-2"
        ? { result: { data: MODELS[1], nextCursor: null } }
        : { result: { data: MODELS[0], nextCursor: "page-2" } };
    case "thread/start":
      return threadStarted(params, `thread-${process.pid}-${id}`);
    case "thread/resume":
      return threadStarted(params, params.threadId);
    case "turn/start": {
      const turnId = `turn-${process.pid}-${id}`;
      const text = params.input.find((input) => input.type === "text")?.text ?? "";

      setImmediate(() => void runTurn(params.threadId, turnId, text.split("\n").at(-1)));

      return { result: { turn: { id: turnId, items: [], status: "inProgress" } } };
    }
    case "turn/steer": {
      if (steered === undefined) return { error: { code: -32_600, message: "no active turn" } };
      steered(params.input.find((input) => input.type === "text")?.text ?? "");
      steered = undefined;

      return { result: { turnId: params.expectedTurnId } };
    }
    case "turn/interrupt":
      interrupted?.();
      interrupted = undefined;

      return { result: {} };
    default:
      return { error: { code: -32_601, message: `fake codex: no ${method}` } };
  }
}

createInterface({ input: process.stdin }).on("line", (line) => {
  if (line.trim() === "") return;
  const message = JSON.parse(line);

  if (log !== undefined) appendFileSync(log, `${line}\n`);

  if (message.method === undefined) {
    waiting.get(message.id)?.(message.result);
    waiting.delete(message.id);

    return;
  }

  if (message.id === undefined) return;
  send({ id: message.id, ...handle(message) });
});
