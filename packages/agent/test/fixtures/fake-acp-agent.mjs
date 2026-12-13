import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";

const env = process.env;
const name = env.FAKE_ACP_NAME ?? "fake";
const modelsIn = env.FAKE_ACP_MODELS ?? "session";
const resume = env.FAKE_ACP_RESUME ?? "resume";
const authFile = env.FAKE_ACP_AUTH;

if (process.argv.includes("--login")) {
  process.stdout.write(
    "Open this link in a browser to log in:\n\n  https://example.test/login?state=s1\n\n",
  );
  const lines = createInterface({ input: process.stdin });

  for await (const line of lines) {
    if (line.trim() === "good-code") {
      writeFileSync(authFile, "signed in");
      process.stdout.write("Logged in.\n");
      process.exit(0);
    }

    process.stdout.write("couldn't log in: the code was refused\n");
    process.exit(1);
  }

  process.exit(1);
}

if (env.FAKE_ACP_INIT === "fail") {
  process.stderr.write("fake agent: this build is broken\n");
  process.exit(3);
}

const THINKING = {
  "m-fast": ["low", "high"],
  "m-deep": ["low", "medium", "high", "xhigh"],
  "oc/free": [],
  "oc/pro": ["none", "low", "high", "default"],
};

const sessions = new Map();
const waiting = new Map();
const open = new Map();
let nextId = 0;
let clientTerminalAuth = false;

const send = (message) =>
  process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
const update = (sessionId, body) =>
  send({ method: "session/update", params: { sessionId, update: body } });
const ask = (method, params) =>
  new Promise((resolve) => {
    const id = `fake-${++nextId}`;

    waiting.set(id, resolve);
    send({ id, method, params });
  });
const signedIn = () => authFile === undefined || existsSync(authFile);
const kept = () =>
  env.FAKE_ACP_SESSIONS && existsSync(env.FAKE_ACP_SESSIONS)
    ? JSON.parse(readFileSync(env.FAKE_ACP_SESSIONS, "utf8"))
    : {};
const keep = (id, cwd) => {
  if (env.FAKE_ACP_SESSIONS) {
    writeFileSync(env.FAKE_ACP_SESSIONS, JSON.stringify({ ...kept(), [id]: { cwd } }));
  }
};

function configOptions(session) {
  const thought = THINKING[session.model] ?? [];
  const options = [];

  if (modelsIn === "config") {
    options.push({
      id: "model",
      name: "Model",
      category: "model",
      type: "select",
      currentValue: session.model,
      options: [
        { group: "free", name: "Free", options: [{ value: "oc/free", name: "Free model" }] },
        { group: "paid", name: "Paid", options: [{ value: "oc/pro", name: "Pro model" }] },
      ],
    });
  }

  if (thought.length > 0) {
    options.push({
      id: modelsIn === "config" ? "effort" : "thought_level",
      name: "Thinking",
      category: "thought_level",
      type: "select",
      currentValue: session.thinking,
      options: thought.map((value) => ({ value, name: value.toUpperCase() })),
    });
  }

  options.push({
    id: "mode",
    name: "Mode",
    category: "mode",
    type: "select",
    currentValue: "default",
    options: [{ value: "default", name: "Default" }],
  });

  return options;
}

function setup(session) {
  return {
    configOptions: configOptions(session),
    ...(modelsIn === "session"
      ? {
          models: {
            currentModelId: session.model,
            availableModels: [
              { modelId: "m-fast", name: "Fast" },
              { modelId: "m-deep", name: "Deep" },
            ],
          },
        }
      : {}),
    modes: { currentModeId: "default", availableModes: [{ id: "default", name: "Default" }] },
  };
}

function newSession(id, cwd) {
  const model = modelsIn === "config" ? "oc/free" : "m-fast";
  const session = { id, cwd, model, thinking: (THINKING[model] ?? [])[0] ?? "default", cost: 0 };

  sessions.set(id, session);
  keep(id, cwd);

  return session;
}

function selectModel(session, model) {
  session.model = model;
  const thought = THINKING[model] ?? [];

  session.thinking = thought.includes(session.thinking)
    ? session.thinking
    : (thought[0] ?? "default");
  update(session.id, {
    sessionUpdate: "config_option_update",
    configOptions: configOptions(session),
  });
}

const said = (session, text) =>
  update(session.id, { sessionUpdate: "agent_message_chunk", content: { type: "text", text } });
const thought = (session, text) =>
  update(session.id, { sessionUpdate: "agent_thought_chunk", content: { type: "text", text } });

async function runTool(session, toolCallId, title, kind, input, end) {
  update(session.id, {
    sessionUpdate: "tool_call",
    toolCallId,
    title,
    kind,
    status: "pending",
    rawInput: {},
  });

  if (env.FAKE_ACP_PERMISSION === "1") {
    await ask("session/request_permission", {
      sessionId: session.id,
      toolCall: { toolCallId, title: `Run ${title}?` },
      options: [
        { optionId: "once", name: "Allow once", kind: "allow_once" },
        { optionId: "always", name: "Always allow", kind: "allow_always" },
        { optionId: "reject", name: "Reject", kind: "reject_once" },
      ],
    });
  }

  update(session.id, {
    sessionUpdate: "tool_call_update",
    toolCallId,
    status: "in_progress",
    rawInput: input,
  });
  update(session.id, {
    sessionUpdate: "tool_call_update",
    toolCallId,
    status: "completed",
    ...end,
  });
}

async function prompt(id, params) {
  const session = sessions.get(params.sessionId);

  if (session === undefined) {
    return send({ id, error: { code: -32_602, message: "No such session" } });
  }
  const text = params.prompt
    .filter((block) => block.type === "text")
    .map((block) => block.text)
    .join("\n");
  const command = text.split("\n\n").at(-1).trim();
  const done = Promise.withResolvers();
  const others = open.get(session.id) ?? [];

  if (others.length > 0) {
    if (env.FAKE_ACP_STEER !== "prompt") {
      return send({
        id,
        error: { code: -32_603, message: "Session already has an active prompt" },
      });
    }

    said(session, `steered: ${command}`);
    send({ id, result: { stopReason: "end_turn" } });
    for (const other of others) other.resolve("end_turn");

    return;
  }

  open.set(session.id, [done]);
  const finish = (stopReason, usage) => {
    open.delete(session.id);
    send({ id, result: { stopReason, ...(usage === undefined ? {} : { usage }) } });
  };

  switch (command) {
    case "hang":
      said(session, "waiting");

      return finish(await done.promise);
    case "silent":
      return;
    case "steer":
      said(session, "first");

      return finish(await done.promise);
    case "die":
      process.stderr.write("fake agent: crashed mid-turn\n");

      return process.exit(1);
    case "refuse":
      said(session, "no");

      return finish("refusal");
    case "question": {
      const answer = await ask("session/request_permission", {
        sessionId: session.id,
        toolCall: { toolCallId: "interaction_1", title: "Ship it?" },
        options: [
          { optionId: "yes", name: "Yes", kind: "allow_once" },
          { optionId: "no", name: "No", kind: "reject_once" },
        ],
      });

      said(session, `answer=${answer.result?.outcome?.optionId ?? "none"}`);

      return finish("end_turn");
    }
    case "tool":
      thought(session, "planning");
      await runTool(
        session,
        "call-1",
        modelsIn === "config" ? "shell" : "Running run_command",
        "execute",
        { command: "echo hi" },
        { content: [{ type: "content", content: { type: "text", text: "hi\n" } }] },
      );
      await runTool(
        session,
        "call-2",
        modelsIn === "config" ? "edit" : "Running edit_file",
        "edit",
        { path: "a.txt" },
        {
          content: [{ type: "diff", path: `${session.cwd}/a.txt`, oldText: "old", newText: "new" }],
        },
      );
      said(session, "done");

      return finish("end_turn", { inputTokens: 10, outputTokens: 5, totalTokens: 15 });
    default:
      thought(session, "thinking about it");
      said(
        session,
        `model=${session.model} thinking=${session.thinking} session=${session.id}${text.includes("This conversation started in another session") ? " replayed" : ""}`,
      );
      session.cost += 0.25;
      update(session.id, {
        sessionUpdate: "usage_update",
        used: 100,
        size: 1000,
        cost: { amount: session.cost, currency: "USD" },
      });

      return finish("end_turn", { inputTokens: 10, outputTokens: 5, totalTokens: 15 });
  }
}

function initialize(params) {
  clientTerminalAuth = params.clientCapabilities?.auth?.terminal === true;
  const methods =
    authFile === undefined
      ? []
      : [
          {
            id: "browser",
            name: "Continue in the browser",
            description: "Sign in with your account",
          },
          { id: "api-key", name: "API key", description: "Use an API key" },
          ...(clientTerminalAuth
            ? [
                {
                  id: "terminal-login",
                  name: "Log in from the terminal",
                  type: "terminal",
                  args: ["--login"],
                },
              ]
            : []),
        ];

  return {
    protocolVersion: 1,
    agentCapabilities: {
      loadSession: resume === "load",
      promptCapabilities: { image: true },
      mcpCapabilities: { http: true },
      sessionCapabilities: {
        close: {},
        ...(modelsIn === "config" ? { delete: {} } : {}),
        ...(resume === "resume" ? { resume: {} } : {}),
      },
      ...(authFile === undefined ? {} : { auth: { logout: {}, status: {} } }),
    },
    agentInfo: { name, version: env.FAKE_ACP_VERSION ?? "1.5.30" },
    authMethods: methods,
  };
}

async function request(id, method, params) {
  const needsAuth = ["session/new", "session/resume", "session/load", "session/prompt"];

  if (needsAuth.includes(method) && !signedIn()) {
    return send({ id, error: { code: -32_000, message: "Authentication required" } });
  }

  switch (method) {
    case "initialize":
      return send({ id, result: initialize(params) });
    case "authenticate":
      if (params.methodId === "browser") {
        writeFileSync(authFile, "signed in");

        return send({ id, result: {} });
      }

      return send({ id, error: { code: -32_602, message: "API_KEY is not set" } });
    case "logout":
      rmSync(authFile, { force: true });

      return send({ id, result: {} });
    case "auth/status":
      return send({
        id,
        result: signedIn()
          ? {
              state: "authenticated",
              accounts: [{ label: "Fake account", email: "dev@example.test", active: true }],
            }
          : { state: "unauthenticated", accounts: [] },
      });
    case "session/new": {
      const session = newSession(`${name}-${Math.random().toString(36).slice(2, 10)}`, params.cwd);

      return send({ id, result: { sessionId: session.id, ...setup(session) } });
    }
    case "session/resume":
    case "session/load": {
      if (kept()[params.sessionId] === undefined) {
        return send({
          id,
          error: { code: -32_602, message: `session not found: ${params.sessionId}` },
        });
      }

      const session = sessions.get(params.sessionId) ?? newSession(params.sessionId, params.cwd);

      if (method === "session/load") said(session, "OLD HISTORY");

      return send({ id, result: setup(session) });
    }
    case "session/set_model":
      selectModel(sessions.get(params.sessionId), params.modelId);

      return send({ id, result: {} });
    case "session/set_config_option": {
      const session = sessions.get(params.sessionId);

      if (params.configId === "model") selectModel(session, params.value);
      else if (params.configId === "effort" || params.configId === "thought_level") {
        if (!(THINKING[session.model] ?? []).includes(params.value)) {
          return send({
            id,
            error: { code: -32_602, message: `effort not found: ${params.value}` },
          });
        }

        session.thinking = params.value;
      }

      return send({ id, result: { configOptions: configOptions(session) } });
    }
    case "session/prompt":
      return prompt(id, params);
    case "session/close":
    case "session/delete":
      sessions.delete(params.sessionId);

      return send({ id, result: {} });
    default:
      return send({ id, error: { code: -32_601, message: `Method not found: ${method}` } });
  }
}

for await (const line of createInterface({ input: process.stdin })) {
  if (line.trim() === "") continue;
  const message = JSON.parse(line);

  if (env.FAKE_ACP_LOG) {
    appendFileSync(env.FAKE_ACP_LOG, `${JSON.stringify({ agent: name, ...message })}\n`);
  }

  if (message.method === undefined) {
    waiting.get(message.id)?.(message);
    waiting.delete(message.id);
  } else if (message.id === undefined) {
    if (message.method === "session/cancel") {
      for (const held of open.get(message.params.sessionId) ?? []) held.resolve("cancelled");
    }
  } else {
    void request(message.id, message.method, message.params);
  }
}
