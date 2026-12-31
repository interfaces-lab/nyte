import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { callNyteTool } from "./nyte-tool.ts";

const env = process.env;
const name = env.FAKE_ACP_NAME ?? "fake";
const modelsIn = env.FAKE_ACP_MODELS ?? "session";
const resume = env.FAKE_ACP_RESUME ?? "resume";
const authFile = env.FAKE_ACP_AUTH;
const isV2 = env.FAKE_ACP_PROTOCOL === "2";
const fakeV2Version = env.FAKE_ACP_FAKE_V2_VERSION === "1";

if (process.argv.includes("--login")) {
  process.stdout.write("Open:\n  https://example.test/login?state=s1\n");
  for await (const line of createInterface({ input: process.stdin })) {
    if (line.trim() !== "") {
      writeFileSync(authFile, "signed in");
      process.exit(0);
    }
  }
  process.exit(1);
}

if (process.argv.includes("usage")) {
  const buckets = [{ id: "gemini-5h", window: "5h", remaining_fraction: 0.25 }];

  console.log(
    JSON.stringify({ command: { data: { groups: [{ name: "Gemini Models", buckets }] } } }),
  );
  process.exit(0);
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

const send = (message) =>
  process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
const update = (sessionId, body) =>
  send({ method: "session/update", params: { sessionId, update: body } });
const said = (session, text) =>
  update(session.id, { sessionUpdate: "agent_message_chunk", content: { type: "text", text } });
const thought = (session, text) =>
  update(session.id, { sessionUpdate: "agent_thought_chunk", content: { type: "text", text } });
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

function configOptions(session) {
  const thoughtLevels = THINKING[session.model] ?? [];
  const options = [];
  const idKey = isV2 ? "configId" : "id";
  if (modelsIn === "config") {
    options.push({
      [idKey]: "model",
      ...(isV2 ? { type: "select", name: "Model" } : {}),
      category: "model",
      currentValue: session.model,
      options: [
        { group: "free", options: [{ value: "oc/free", name: "Free model" }] },
        { group: "paid", options: [{ value: "oc/pro", name: "Pro model" }] },
      ],
    });
  }
  if (thoughtLevels.length > 0) {
    options.push({
      [idKey]: modelsIn === "config" ? "effort" : "thought_level",
      ...(isV2 ? { type: "select", name: "Effort" } : {}),
      category: "thought_level",
      currentValue: session.thinking,
      options: thoughtLevels.map((value) => ({ value, name: value.toUpperCase() })),
    });
  }
  return options;
}

const setup = (session) => ({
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
});

function newSession(id, cwd) {
  const model = modelsIn === "config" ? "oc/free" : "m-fast";
  const session = { id, cwd, model, thinking: (THINKING[model] ?? [])[0] ?? "default", cost: 0 };
  sessions.set(id, session);
  if (env.FAKE_ACP_SESSIONS) {
    writeFileSync(env.FAKE_ACP_SESSIONS, JSON.stringify({ ...kept(), [id]: { cwd } }));
  }
  return session;
}

function selectModel(session, model) {
  session.model = model;
  const levels = THINKING[model] ?? [];
  session.thinking = levels.includes(session.thinking)
    ? session.thinking
    : (levels[0] ?? "default");
  update(session.id, {
    sessionUpdate: "config_option_update",
    configOptions: configOptions(session),
  });
}

async function runTool(session, toolCallId, title, kind, input, content) {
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
    content,
  });
}

async function delegate(session, input) {
  const [server] = session.mcpServers;
  const nyte = { url: server.url, authorization: server.headers[0].value };
  const scripted = modelsIn === "config";
  const call = {
    toolCallId: `call-${++nextId}`,
    title: scripted ? "execute" : "Running call_mcp_tool",
    rawInput: scripted
      ? { code: `return await tools.nyte.delegate(${JSON.stringify(input)})` }
      : { ServerName: "nyte", ToolName: "delegate", Arguments: input },
  };
  const starts = () =>
    update(session.id, { sessionUpdate: "tool_call", kind: "other", status: "pending", ...call });

  if (!scripted) starts();
  const answering = callNyteTool(nyte, "delegate", input);
  if (scripted) setTimeout(starts, 20);
  const report = await answering;

  update(session.id, {
    sessionUpdate: "tool_call_update",
    toolCallId: call.toolCallId,
    status: "completed",
    content: [{ type: "content", content: { type: "text", text: report } }],
  });
  return report;
}

async function released() {
  while (!existsSync(env.FAKE_ACP_RELEASE)) await new Promise((done) => setTimeout(done, 10));
  rmSync(env.FAKE_ACP_RELEASE);
}

async function prompt(id, params) {
  const session = sessions.get(params.sessionId);
  if (session === undefined) {
    return send({ id, error: { code: -32_602, message: "No such session" } });
  }
  const text = params.prompt
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join("\n\n");
  const command = text.split("\n\n").at(-1).trim();
  const [, delegated] = /^delegate (\{.*\})$/u.exec(command) ?? [];
  const active = open.get(session.id);

  if (active !== undefined) {
    said(session, `steered: ${command}`);
    send({ id, result: { stopReason: "end_turn" } });
    active.resolve("end_turn");
    return;
  }

  const done = Promise.withResolvers();
  open.set(session.id, done);
  if (isV2) {
    send({ id, result: {} });
    update(session.id, { sessionUpdate: "state_update", state: "running" });
  }
  const finish = (stopReason, usage, error) => {
    open.delete(session.id);
    if (isV2) {
      const payload = `${JSON.stringify({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId: session.id,
          update: {
            sessionUpdate: "state_update",
            state: "idle",
            stopReason,
            ...(usage === undefined ? {} : { usage }),
            ...(error === undefined ? {} : { error }),
          },
        },
      })}\n`;
      if (env.FAKE_ACP_EXIT_AFTER === "1") {
        process.stdout.end(payload, () => setTimeout(() => process.exit(0), 60));
        return;
      }
      process.stdout.write(payload);
      return;
    }
    const payload = `${JSON.stringify({
      jsonrpc: "2.0",
      id,
      result: { stopReason, ...(usage === undefined ? {} : { usage }) },
    })}\n`;
    if (env.FAKE_ACP_EXIT_AFTER === "1") {
      process.stdout.end(payload, () => setTimeout(() => process.exit(0), 60));
      return;
    }
    process.stdout.write(payload);
  };

  if (delegated !== undefined) {
    const report = await delegate(session, JSON.parse(delegated));

    said(session, `The report: ${report}`);
    return finish("end_turn");
  }

  if (command.startsWith("form ")) {
    const { method, request, call } = JSON.parse(command.slice(5));
    said(session, "Caching is already compiled in.");
    if (call) update(session.id, { sessionUpdate: "tool_call", status: "in_progress", ...call });
    if (!method) return finish("end_turn");
    if (isV2) update(session.id, { sessionUpdate: "state_update", state: "requires_action" });
    const answer = await Promise.race([
      ask(method, { sessionId: session.id, ...request }),
      done.promise,
    ]);
    if (answer === "cancelled") return finish("cancelled");
    if (call) {
      update(session.id, {
        sessionUpdate: "tool_call_update",
        toolCallId: call.toolCallId,
        status: "completed",
      });
    }
    said(session, `received ${JSON.stringify(answer.result ?? answer.error)}`);
    return finish("end_turn");
  }

  switch (command) {
    case "hang":
      said(session, "waiting");
      return finish(await done.promise);
    case "silent":
      return;
    case "plan, then wait":
    case "plan again":
      update(session.id, {
        sessionUpdate: "plan",
        entries: [{ content: command, priority: "medium", status: "in_progress" }],
      });
      await new Promise((done) => setTimeout(done, 100));
      said(session, `planned: ${command}`);
      if (command === "plan, then wait") await released();
      return finish("end_turn");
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
    case "v2-error":
      said(session, "partial");
      return finish("error", undefined, { code: -32_001, message: "v2 exploded" });
    case "v2-features": {
      update(session.id, {
        sessionUpdate: "plan_update",
        plan: {
          type: "items",
          planId: "p1",
          entries: [
            { content: "Inspect protocol", priority: "high", status: "completed" },
            { content: "Wire updates", priority: "medium", status: "in_progress" },
          ],
        },
      });
      await ask("session/request_permission", {
        sessionId: session.id,
        title: "Run tests",
        subject: { type: "command", command: "pnpm test", cwd: session.cwd, toolCallId: "cmd-1" },
        options: [
          { optionId: "allow", name: "Allow", kind: "allow_once" },
          { optionId: "deny", name: "Deny", kind: "reject_once" },
        ],
      });
      update(session.id, {
        sessionUpdate: "tool_call_update",
        toolCallId: "v2-edit-1",
        name: "edit_file",
        kind: "edit",
        status: "in_progress",
        rawInput: { path: "b.txt" },
      });
      update(session.id, {
        sessionUpdate: "tool_call_content_chunk",
        toolCallId: "v2-edit-1",
        content: {
          type: "diff",
          changes: [{ path: `${session.cwd}/b.txt`, oldText: "before", newText: "after" }],
        },
      });
      update(session.id, {
        sessionUpdate: "tool_call_update",
        toolCallId: "v2-edit-1",
        status: "completed",
      });
      update(session.id, {
        sessionUpdate: "tool_call_update",
        toolCallId: "v2-chunk-1",
        name: "read_notes",
        kind: "read",
        status: "in_progress",
        rawInput: { path: "notes.txt" },
      });
      update(session.id, {
        sessionUpdate: "tool_call_content_chunk",
        toolCallId: "v2-chunk-1",
        content: { type: "content", content: { type: "text", text: "Hello " } },
      });
      update(session.id, {
        sessionUpdate: "tool_call_content_chunk",
        toolCallId: "v2-chunk-1",
        content: { type: "content", content: { type: "text", text: "world" } },
      });
      update(session.id, {
        sessionUpdate: "tool_call_update",
        toolCallId: "v2-chunk-1",
        status: "completed",
      });
      update(session.id, {
        sessionUpdate: "tool_call_update",
        toolCallId: "v2-linked-term",
        name: "run_linked",
        kind: "execute",
        status: "in_progress",
        rawInput: { command: "echo linked" },
      });
      update(session.id, {
        sessionUpdate: "terminal_update",
        terminalId: "term-linked",
        command: "echo linked",
      });
      update(session.id, {
        sessionUpdate: "terminal_output_chunk",
        terminalId: "term-linked",
        data: "linked output\n",
      });
      update(session.id, {
        sessionUpdate: "tool_call_content_chunk",
        toolCallId: "v2-linked-term",
        content: { type: "terminal", terminalId: "term-linked" },
      });
      update(session.id, {
        sessionUpdate: "terminal_update",
        terminalId: "term-linked",
        exitStatus: { exitCode: 0 },
      });
      update(session.id, {
        sessionUpdate: "tool_call_update",
        toolCallId: "v2-linked-term",
        status: "completed",
      });
      update(session.id, {
        sessionUpdate: "terminal_update",
        terminalId: "term-1",
        command: "pnpm test",
        cwd: session.cwd,
      });
      update(session.id, {
        sessionUpdate: "terminal_output_chunk",
        terminalId: "term-1",
        data: "passing\n",
      });
      update(session.id, {
        sessionUpdate: "terminal_update",
        terminalId: "term-1",
        exitStatus: { exitCode: 0 },
      });
      update(session.id, {
        sessionUpdate: "terminal_update",
        terminalId: "term-fail",
        command: "false",
      });
      update(session.id, {
        sessionUpdate: "terminal_update",
        terminalId: "term-fail",
        exitStatus: { exitCode: 2 },
      });
      update(session.id, {
        sessionUpdate: "subagent_update",
        sessionId: "child-1",
        title: "Audit types",
        state: { state: "running" },
      });
      update("child-1", {
        sessionUpdate: "session_message",
        messageId: "sm-1",
        senderSessionId: session.id,
        recipientSessionId: "child-1",
        content: [{ type: "text", text: "Check strictness" }],
      });
      update(session.id, {
        sessionUpdate: "session_message",
        messageId: "sm-reply",
        senderSessionId: "child-1",
        recipientSessionId: session.id,
        content: [{ type: "text", text: "Parent reply should not spawn delegate" }],
      });
      update(session.id, {
        sessionUpdate: "subagent_update",
        sessionId: "child-1",
        state: { state: "idle", stopReason: "end_turn" },
      });
      update(session.id, {
        sessionUpdate: "compaction_update",
        compactionId: "cmp-fail",
        status: "in_progress",
      });
      update(session.id, {
        sessionUpdate: "compaction_update",
        compactionId: "cmp-fail",
        status: "failed",
      });
      update(session.id, {
        sessionUpdate: "compaction_update",
        compactionId: "cmp-1",
        status: "in_progress",
      });
      update(session.id, {
        sessionUpdate: "compaction_summary_chunk",
        compactionId: "cmp-1",
        content: { type: "text", text: "Compacted earlier work." },
      });
      update(session.id, {
        sessionUpdate: "compaction_update",
        compactionId: "cmp-1",
        status: "completed",
        summary: null,
      });
      update(session.id, {
        sessionUpdate: "agent_message_chunk",
        messageId: "m-1",
        content: { type: "text", text: "all " },
      });
      update(session.id, {
        sessionUpdate: "agent_message",
        messageId: "m-1",
        content: [{ type: "text", text: "all good" }],
      });
      return finish("end_turn", { inputTokens: 20, outputTokens: 10 });
    }
    case "tool":
      thought(session, "planning");
      await runTool(session, "call-1", "Running run_command", "execute", { command: "echo hi" }, [
        { type: "content", content: { type: "text", text: "hi\n" } },
      ]);
      await runTool(session, "call-2", "Running edit_file", "edit", { path: "a.txt" }, [
        { type: "diff", path: `${session.cwd}/a.txt`, oldText: "old", newText: "new" },
      ]);
      said(session, "done");
      return finish("end_turn", { inputTokens: 10, outputTokens: 5 });
    default:
      thought(session, "thinking about it");
      said(
        session,
        `model=${session.model} thinking=${session.thinking} session=${session.id}${text.includes("This conversation started in another session") ? " replayed" : ""}`,
      );
      session.cost += 0.25;
      update(session.id, { sessionUpdate: "usage_update", cost: { amount: session.cost } });
      return finish("end_turn", { inputTokens: 10, outputTokens: 5 });
  }
}

async function request(id, method, params) {
  if (
    ["session/new", "session/resume", "session/load", "session/prompt"].includes(method) &&
    !signedIn()
  ) {
    return send({ id, error: { code: -32_000, message: "Authentication required" } });
  }

  switch (method) {
    case "initialize":
      if (isV2) {
        return send({
          id,
          result: {
            protocolVersion: 2,
            info: { name, version: "2.0.0" },
            capabilities: {
              session: {
                prompt: { image: {} },
                mcp: { http: {} },
                ...(modelsIn === "config" ? { delete: {} } : {}),
              },
              ...(authFile === undefined ? {} : { auth: { status: {} } }),
            },
            authMethods:
              authFile === undefined
                ? []
                : [
                    { methodId: "browser", name: "Continue in the browser", type: "agent" },
                    { methodId: "api-key", name: "API key", type: "agent" },
                    ...(params.capabilities?.auth?.terminal != null
                      ? [
                          {
                            methodId: "terminal-login",
                            name: "Log in from the terminal",
                            type: "terminal",
                            args: ["--login"],
                            env: [{ name: "FAKE_V2_ENV", value: "1" }],
                          },
                        ]
                      : []),
                  ],
          },
        });
      }
      return send({
        id,
        result: {
          protocolVersion: fakeV2Version ? 2 : 1,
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
          agentInfo: { name, version: "1.5.30" },
          authMethods:
            authFile === undefined
              ? []
              : [
                  { id: "browser", name: "Continue in the browser" },
                  { id: "api-key", name: "API key" },
                  ...(params.clientCapabilities?.auth?.terminal === true
                    ? [
                        {
                          id: "terminal-login",
                          name: "Log in from the terminal",
                          type: "terminal",
                          args: ["--login"],
                        },
                      ]
                    : []),
                ],
        },
      });
    case "authenticate":
    case "auth/login":
      if (params.methodId === "browser") {
        writeFileSync(authFile, "signed in");
        return send({ id, result: {} });
      }
      return send({ id, error: { code: -32_602, message: "API_KEY is not set" } });
    case "logout":
    case "auth/logout":
      rmSync(authFile, { force: true });
      return send({ id, result: {} });
    case "auth/status":
      return send({
        id,
        result: {
          accounts: signedIn()
            ? [{ label: "Fake account", email: "dev@example.test", active: true }]
            : [],
        },
      });
    case "session/new": {
      const session = newSession(`${name}-${Math.random().toString(36).slice(2, 10)}`, params.cwd);
      session.mcpServers = params.mcpServers;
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
    appendFileSync(
      env.FAKE_ACP_LOG,
      `${JSON.stringify({ agent: name, pid: process.pid, ...message })}\n`,
    );
  }
  if (message.method === undefined) {
    waiting.get(message.id)?.(message);
    waiting.delete(message.id);
  } else if (message.id === undefined) {
    if (message.method === "session/cancel") {
      open.get(message.params.sessionId)?.resolve("cancelled");
    }
  } else {
    void request(message.id, message.method, message.params);
  }
}
