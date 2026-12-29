#!/usr/bin/env node

import { appendFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fakeTrust } from "./fake-codex-trust.mjs";
import { callNyteTool } from "./nyte-tool.ts";

const log = process.env.FAKE_CODEX_LOG;

if (log !== undefined) {
  const { NYTE_HOME, NYTE_CHAT, PATH } = process.env;

  appendFileSync(
    log,
    `${JSON.stringify({ method: "started", params: { NYTE_HOME, NYTE_CHAT, PATH, cwd: process.cwd() } })}\n`,
  );
}
const trust = fakeTrust(process.env.CODEX_HOME, process.argv);
const waiting = new Map();
const threads = new Map();
const servers = new Map();
const titleThreads = new Set();
let nextRequest = 0;
let experimental = false;
let steered;
let interrupted;
let terminated;
let finishLeft;
let turns = 0;

const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
const notify = (method, params) => send({ method, params });
const ask = (method, params) =>
  new Promise((resolve) => {
    const id = nextRequest++;

    waiting.set(id, resolve);
    send({ id, method, params });
  });

const efforts = (levels) => levels.map((reasoningEffort) => ({ reasoningEffort }));
const LUNA = { id: "gpt-5.6-luna", supportedReasoningEfforts: efforts(["low", "high"]) };
const MODELS = [
  [
    {
      id: "fake-mini",
      displayName: "Fake Mini",
      hidden: false,
      supportedReasoningEfforts: efforts(["low", "medium", "high"]),
      defaultReasoningEffort: "low",
      inputModalities: ["text", "image"],
    },
  ],
  [
    {
      id: "fake-max",
      displayName: "Fake Max",
      hidden: false,
      supportedReasoningEfforts: efforts(["low", "xhigh", "ultra", "persistent", "unheard-of"]),
      serviceTiers: [{ id: "priority", name: "Fast" }],
      defaultReasoningEffort: "xhigh",
      inputModalities: ["text"],
    },
    { id: "fake-hidden", displayName: "Hidden", hidden: true },
  ],
];

const RATE_LIMITS = {
  planType: "pro",
  primary: { usedPercent: 7, windowDurationMins: 10_080, resetsAt: 1_798_410_052 },
  secondary: { usedPercent: 3, windowDurationMins: 300, resetsAt: 1_798_410_052 },
};

const item = (threadId, kind, value) => notify(`item/${kind}`, { threadId, item: value });
const say = (threadId, id, text) => {
  item(threadId, "started", { type: "agentMessage", id, text: "", phase: "final_answer" });
  notify("item/agentMessage/delta", { threadId, itemId: id, delta: text });
  item(threadId, "completed", { type: "agentMessage", id, text });
};
const formatDiff = (from, to, body) => `diff --git a/${from} b/${to}\n${body}`;
const created = (file, text) =>
  formatDiff(file, file, `new file mode 100644\n@@ -0,0 +1 @@\n+${text}`);
const command = (threadId, id, line, extra = {}) => {
  const value = {
    type: "commandExecution",
    id,
    command: `/bin/zsh -lc '${line}'`,
    cwd: threads.get(threadId),
    status: "inProgress",
    ...extra,
  };

  item(threadId, "started", value);

  return (output, status, exitCode) => {
    if (output !== "") {
      notify("item/commandExecution/outputDelta", { threadId, itemId: id, delta: output });
    }
    item(threadId, "completed", { ...value, status, aggregatedOutput: output, exitCode });
  };
};
const usage = (threadId) =>
  notify("thread/tokenUsage/updated", {
    threadId,
    tokenUsage: {
      last: { inputTokens: 20, cachedInputTokens: 5, cacheWriteInputTokens: 1, outputTokens: 10 },
    },
  });
const complete = (threadId, id, status, error = null) =>
  notify("turn/completed", { threadId, turn: { id, status, error } });

async function runTurn(threadId, turnId, text) {
  const n = ++turns;

  notify("turn/started", { threadId, turn: { id: turnId, status: "inProgress" } });

  if (text === "fail") {
    complete(threadId, turnId, "failed", {
      message: "You've hit your usage limit.",
      codexErrorInfo: "usageLimitExceeded",
    });

    return;
  }

  if (text.includes("asked the summary to")) {
    say(threadId, `msg-${n}-summary`, `What Codex kept: ${text}`);
    complete(threadId, turnId, "completed");

    return;
  }

  if (text === "summarize slowly") {
    say(threadId, `msg-${n}-partial`, "So far");
    await new Promise((resolve) => (interrupted = resolve));
    complete(threadId, turnId, "interrupted");

    return;
  }

  if (text.startsWith("delegate ")) {
    const input = JSON.parse(text.slice("delegate ".length));
    const server = servers.get(threadId);
    const value = {
      type: "mcpToolCall",
      id: `exec-delegate-${n}`,
      server: "nyte",
      tool: "delegate",
      arguments: input,
      status: "inProgress",
    };

    item(threadId, "started", value);
    const report = await callNyteTool(
      { url: server.url, authorization: server.http_headers.Authorization },
      "delegate",
      input,
      { callId: value.id },
    );

    item(threadId, "completed", {
      ...value,
      status: "completed",
      result: { content: [{ type: "text", text: report }] },
    });
    say(threadId, `msg-${n}-delegated`, `The report: ${report}`);
    complete(threadId, turnId, "completed");

    return;
  }

  if (text.includes("reply then hold")) {
    item(threadId, "started", {
      type: "agentMessage",
      id: `msg-${n}-mid`,
      text: "",
      phase: "commentary",
    });
    notify("item/agentMessage/delta", {
      threadId,
      itemId: `msg-${n}-mid`,
      delta: "I agree. I overcomplicated it.",
    });
    item(threadId, "completed", {
      type: "agentMessage",
      id: `msg-${n}-mid`,
      text: "I agree. I overcomplicated it.",
      phase: "commentary",
    });
    const steer = await new Promise((resolve) => (steered = resolve));

    say(threadId, `msg-${n}-after`, `Continuing: ${steer}`);
    usage(threadId);
    complete(threadId, turnId, "completed");

    return;
  }

  if (text.includes("stale turn")) {
    say(threadId, `msg-${n}-real`, "Real answer.");
    complete(threadId, turnId, "completed");

    return;
  }

  if (text.includes("hold")) {
    const done = command(threadId, `exec-hold-${n}`, "hold");
    const steer = await new Promise((resolve) => (steered = resolve));

    done("held\n", "completed", 0);
    say(threadId, `msg-${n}-steer`, `Answered: ${steer}`);
    usage(threadId);
    complete(threadId, turnId, "completed");

    return;
  }

  if (text.includes("sleep")) {
    const done = command(threadId, `exec-sleep-${n}`, "sleep 60");

    await new Promise((resolve) => (interrupted = resolve));
    done("", "failed", null);
    complete(threadId, turnId, "interrupted");

    return;
  }

  if (text.includes("ask")) {
    const answer = await ask("item/tool/requestUserInput", {
      threadId,
      questions: [
        { id: "color", question: "Red or blue?", options: [{ label: "Red" }, { label: "Blue" }] },
      ],
    });

    say(threadId, `msg-${n}-asked`, `You chose ${answer.answers.color.answers.join(",")}`);
    complete(threadId, turnId, "completed");

    return;
  }

  if (text.includes("inspect")) {
    command(threadId, `exec-read-${n}`, "sed -n 1,2p a.txt", {
      commandActions: [
        { type: "read", command: "sed -n 1,2p a.txt", name: "a.txt", path: "a.txt" },
      ],
    })("a\n", "completed", 0);
    command(threadId, `exec-inspect-${n}`, "cat a.txt && rg foo src", {
      commandActions: [
        { type: "read", command: "cat a.txt", name: "a.txt", path: "a.txt" },
        { type: "search", command: "rg foo src", query: "foo", path: "src" },
      ],
    })("a\n", "completed", 0);
    say(threadId, `msg-${n}-inspected`, "Inspected.");
    complete(threadId, turnId, "completed");

    return;
  }

  if (text.includes("patch")) {
    const cwd = threads.get(threadId);
    const value = {
      type: "fileChange",
      id: `patch-${n}`,
      status: "inProgress",
      changes: [
        {
          path: join(cwd, "edit.txt"),
          kind: { type: "update", move_path: null },
          diff: "@@ -1,2 +1,2 @@\n one\n-two\n+TWO\n",
        },
        { path: "added.txt", kind: { type: "add" }, diff: "fresh\n" },
        { path: join(cwd, "gone.txt"), kind: { type: "delete" }, diff: "bye\n" },
        {
          path: join(cwd, "old-name.txt"),
          kind: { type: "update", move_path: join(cwd, "new-name.txt") },
          diff: `@@ -1 +1 @@\n-was here\n+moved\n\n\nMoved to: ${join(cwd, "new-name.txt")}`,
        },
      ],
    };

    item(threadId, "started", value);
    await ask("item/fileChange/requestApproval", { threadId, itemId: value.id });
    writeFileSync(join(cwd, "edit.txt"), "one\nTWO\n");
    writeFileSync(join(cwd, "added.txt"), "fresh\n");
    rmSync(join(cwd, "gone.txt"));
    rmSync(join(cwd, "old-name.txt"));
    writeFileSync(join(cwd, "new-name.txt"), "moved\n");
    item(threadId, "completed", { ...value, status: "completed" });
    notify("turn/diff/updated", {
      threadId,
      turnId,
      diff: [
        created("added.txt", "fresh\n"),
        formatDiff("old-name.txt", "new-name.txt", "@@ -1 +1 @@\n-was here\n+moved\n"),
      ].join(""),
    });
    say(threadId, `msg-${n}-patched`, "Patched.");
    complete(threadId, turnId, "completed");

    return;
  }

  if (text.includes("team")) {
    const cwd = threads.get(threadId);
    const child = `child-${n}`;
    const childTurn = `child-turn-${n}`;
    const activity = (id, kind) => {
      const value = { type: "subAgentActivity", id, kind, model: "fake-max", agentThreadId: child };

      item(threadId, "started", { ...value, agentPath: "/root/fix_parser" });
      item(threadId, "completed", { ...value, agentPath: "/root/fix_parser" });
    };
    const report = (answer) => {
      const patch = {
        type: "fileChange",
        id: `child-patch-${n}`,
        status: "inProgress",
        changes: [{ path: join(cwd, "parser.txt"), kind: { type: "add" }, diff: "" }],
      };

      item(child, "started", patch);
      writeFileSync(join(cwd, "parser.txt"), "fixed\n");
      item(child, "completed", { ...patch, status: "completed" });
      notify("turn/diff/updated", {
        threadId: child,
        turnId: childTurn,
        diff: created("parser.txt", "fixed\n"),
      });
      say(child, `child-msg-${n}`, answer);
      usage(child);
      activity(`done-${n}`, "completed");
      complete(child, childTurn, "completed");
    };

    threads.set(child, cwd);
    activity(`spawn-${n}`, "started");
    notify("turn/started", { threadId: child, turn: { id: childTurn, status: "inProgress" } });
    usage(threadId);

    if (text.includes("message root")) {
      for (const id of [`note-${n}-1`, `note-${n}-2`]) {
        const note = { type: "subAgentActivity", id, kind: "interacted", agentThreadId: threadId };

        item(child, "completed", { ...note, agentPath: "/root" });
      }
      report("The parser is fixed.");
      usage(threadId);
      say(threadId, `msg-${n}-root`, "The team is done.");
      usage(threadId);
      complete(threadId, turnId, "completed");

      return;
    }
    if (text.includes("wait for")) {
      const waited = {
        type: "collabAgentToolCall",
        id: `wait-${n}`,
        tool: "wait",
        agentsStates: {},
      };

      item(threadId, "started", waited);
      report("The parser is fixed.");
      item(threadId, "completed", { ...waited, status: "completed" });
      usage(threadId);
      say(threadId, `msg-${n}-waited`, "It is fixed.");
      usage(threadId);
      complete(threadId, turnId, "completed");

      return;
    }
    if (text.includes("stop")) {
      const done = command(threadId, `exec-awaited-${n}`, "sleep 60", { processId: "awaited" });

      await new Promise((resolve) => (interrupted = resolve));
      done("", "failed", -1);
      complete(threadId, turnId, "interrupted");
      setTimeout(() => report("Still fixed it."), 200);

      return;
    }

    const done = command(threadId, `exec-left-${n}`, "pnpm dev", { processId: "left" });

    usage(threadId);
    say(threadId, `msg-${n}-team`, "They are working.");
    usage(threadId);
    complete(threadId, turnId, "completed");
    terminated = () => done("", "failed", -1);
    if (text.includes("leave")) {
      finishLeft = () => report("The parser is fixed.");

      return;
    }
    setTimeout(() => report("The parser is fixed."), 200);
    setTimeout(() => {
      terminated = undefined;
      done("listening\n", "completed", 0);
    }, 1000);

    return;
  }

  if (text.includes("spawn")) {
    const collab = (id, tool, extra) => {
      const value = {
        type: "collabAgentToolCall",
        id,
        tool,
        status: "inProgress",
        prompt: null,
        receiverThreadIds: [],
        agentsStates: {},
        ...extra,
      };

      item(threadId, "started", value);
      item(threadId, "completed", { ...value, status: "completed" });
    };

    collab(`spawn-${n}`, "spawnAgent", {
      prompt: "Count the files",
      receiverThreadIds: ["child-1"],
      agentsStates: { "child-1": { status: "pendingInit", message: null } },
    });
    collab(`wait-${n}`, "wait", {
      receiverThreadIds: ["child-1"],
      agentsStates: { "child-1": { status: "completed", message: "42 files." } },
    });
    say(threadId, `msg-${n}-spawned`, "Counted.");
    complete(threadId, turnId, "completed");

    return;
  }

  if (text.includes("plan")) {
    notify("turn/plan/updated", {
      threadId,
      turnId,
      explanation: "Two steps.",
      plan: [
        { step: "Read the code", status: "completed" },
        { step: "Fix the bug", status: "inProgress" },
      ],
    });
    notify("turn/plan/updated", {
      threadId,
      turnId,
      explanation: null,
      plan: [
        { step: "Read the code", status: "completed" },
        { step: "Fix the bug", status: "completed" },
      ],
    });
    say(threadId, `msg-${n}-planned`, "Planned.");
    complete(threadId, turnId, "completed");

    return;
  }

  item(threadId, "started", { type: "reasoning", id: `rs-${n}`, summary: [] });
  notify("item/reasoning/summaryTextDelta", {
    threadId,
    itemId: `rs-${n}`,
    delta: "Let me run it.",
  });
  item(threadId, "completed", { type: "reasoning", id: `rs-${n}`, summary: ["Let me run it."] });
  say(threadId, `msg-${n}-a`, "Running it.");

  const done = command(threadId, `exec-${n}`, "echo hi");
  const approval = await ask("item/commandExecution/requestApproval", {
    threadId,
    itemId: `exec-${n}`,
    command: "echo hi",
  });

  if (approval.decision === "accept") done("hi\n", "completed", 0);
  else done("", "declined", null);

  await ask("mcpServer/elicitation/request", {
    threadId,
    mode: "form",
    _meta: { codex_approval_kind: "mcp_tool_call" },
    message: "Allow the nyte MCP server to run tool delegate?",
    requestedSchema: { type: "object", properties: {} },
  });

  say(threadId, `msg-${n}-b`, `Answered: ${text}`);
  usage(threadId);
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

  threads.set(id, params.cwd ?? process.cwd());
  if (log !== undefined) {
    const loaded = trust.loads(threads.get(id));

    appendFileSync(log, `${JSON.stringify({ method: "loaded", params: { loaded } })}\n`);
  }
  servers.set(id, params.config?.mcp_servers?.nyte);
  notify("thread/started", { thread: { id } });

  return { result: { thread: { id } } };
}

function handle({ id, method, params }) {
  switch (method) {
    case "initialize":
      experimental = params.capabilities?.experimentalApi === true;

      return { result: { userAgent: "fake-codex" } };
    case "account/read":
      return {
        result:
          process.env.FAKE_CODEX_NO_AUTH_REQUIRED === "1"
            ? { account: null, requiresOpenaiAuth: false }
            : { account: process.env.FAKE_CODEX_SIGNED_OUT === "1" ? null : { type: "chatgpt" } },
      };
    case "model/list":
      return params.cursor === "page-2"
        ? {
            result: {
              data: process.env.FAKE_CODEX_LUNA === "1" ? [...MODELS[1], LUNA] : MODELS[1],
              nextCursor: null,
            },
          }
        : { result: { data: MODELS[0], nextCursor: "page-2" } };
    case "thread/start":
      if (params.cwd !== undefined && params.sandbox === "danger-full-access") {
        trust.mark(params.cwd);
      }

      if (params.isolatedDynamicTools === true) {
        const thread = `title-${process.pid}-${id}`;

        titleThreads.add(thread);

        return {
          result: { thread: { id: thread }, model: params.model, isolatedDynamicTools: true },
        };
      }

      return threadStarted(params, `thread-${process.pid}-${id}`);
    case "thread/unsubscribe":
      return { result: { status: "unsubscribed" } };
    case "thread/resume":
      return threadStarted(params, params.threadId);
    case "thread/fork":
      return threadStarted(params, `thread-fork-${process.pid}-${id}`);
    case "turn/start": {
      const turnId = `turn-${process.pid}-${id}`;

      if (titleThreads.has(params.threadId)) {
        setImmediate(() => {
          notify("turn/started", { threadId: params.threadId, turn: { id: turnId } });
          say(params.threadId, "msg-title", "Fetch timeout on CI");
          usage(params.threadId);
          complete(params.threadId, turnId, "completed");
        });

        return { result: { turn: { id: turnId } } };
      }
      threads.set(params.threadId, params.cwd ?? threads.get(params.threadId));
      const text = params.input.findLast((input) => input.type === "text")?.text ?? "";

      const lastLine = text.split("\n").at(-1);

      if (lastLine === "refuse") {
        finishLeft?.();
        finishLeft = undefined;

        return { error: { code: -32_600, message: "fake codex: refused" } };
      }
      if (lastLine === "stale turn") complete(params.threadId, "stale-turn-id", "completed");

      setImmediate(() => void runTurn(params.threadId, turnId, lastLine));

      return { result: { turn: { id: turnId } } };
    }
    case "account/rateLimits/read":
      return { result: { rateLimits: RATE_LIMITS } };
    case "thread/compact/start":
      setImmediate(() => {
        notify("turn/started", { threadId: params.threadId, turn: { id: "compact" } });
        for (const [limitId, usedPercent] of [
          ["codex", 9],
          ["codex_other", 99],
        ]) {
          notify("account/rateLimits/updated", {
            rateLimits: {
              limitId,
              planType: null,
              primary: { ...RATE_LIMITS.primary, usedPercent },
              secondary: null,
            },
          });
        }
        complete(params.threadId, "compact", "completed");
      });

      return { result: {} };
    case "thread/inject_items":
      return { result: {} };
    case "turn/steer": {
      if (steered === undefined) return { error: { code: -32_600, message: "no active turn" } };
      steered(params.input.find((input) => input.type === "text")?.text ?? "");
      steered = undefined;

      return { result: { turnId: params.expectedTurnId } };
    }
    case "thread/backgroundTerminals/terminate":
      setImmediate(() => terminated?.());

      return { result: { terminated: true } };
    case "turn/interrupt":
      if (params.threadId.startsWith("child-")) {
        complete(params.threadId, params.turnId, "interrupted");

        return { result: {} };
      }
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
  if (message.id !== undefined) send({ id: message.id, ...handle(message) });
});
