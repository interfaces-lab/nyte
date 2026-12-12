import { spawn } from "node:child_process";
import readline from "node:readline";

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
const pendingCancels = new Map();
const pendingSteers = new Map();
let currentModel = "gemini-3.1-pro";
let currentThinking = "medium";
let systemPromptAppend = "";
let mcpServer = undefined;
let sessionCounter = 0;

function send(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

let clientReqId = 1000;
const clientPending = new Map();

function callClient(method, params) {
  const id = clientReqId++;
  return new Promise((resolve, reject) => {
    clientPending.set(id, { resolve, reject });
    send({ jsonrpc: "2.0", id, method, params });
  });
}

async function callMcp(toolName, args) {
  if (!mcpServer) throw new Error("No MCP server configured");
  const headers = { "content-type": "application/json" };
  for (const h of mcpServer.headers ?? []) {
    headers[h.name] = h.value;
  }
  const initRes = await fetch(mcpServer.url, {
    method: "POST",
    headers,
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
  });
  await initRes.json();

  const callRes = await fetch(mcpServer.url, {
    method: "POST",
    headers,
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: toolName, arguments: args },
    }),
  });
  const body = await callRes.json();
  return body.result;
}

function promptText(blocks) {
  if (!Array.isArray(blocks)) return "";
  return blocks
    .filter((b) => b && b.type === "text" && typeof b.text === "string")
    .map((b) => b.text)
    .join("\n");
}

rl.on("line", (line) => {
  if (!line.trim()) return;
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return;
  }

  if (msg.id !== undefined && msg.method === undefined) {
    const waiting = clientPending.get(msg.id);
    if (waiting) {
      clientPending.delete(msg.id);
      if (msg.error) waiting.reject(new Error(msg.error.message));
      else waiting.resolve(msg.result);
    }
    return;
  }

  if (msg.method === "session/cancel") {
    const sid = msg.params?.sessionId;
    const cancel = pendingCancels.get(sid);
    if (cancel) {
      pendingCancels.delete(sid);
      cancel();
    }
    return;
  }

  void handleRequest(msg).catch((err) => {
    if (msg.id !== undefined) {
      send({
        jsonrpc: "2.0",
        id: msg.id,
        error: { code: -32603, message: err instanceof Error ? err.message : String(err) },
      });
    }
  });
});

async function handleRequest(msg) {
  const { id, method, params } = msg;

  if (method === "initialize") {
    send({
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: 1,
        agentInfo: { name: "agy-fake", version: "1.5.27" },
        agentCapabilities: {
          promptCapabilities: { image: true, audio: true, embeddedContext: true },
          sessionCapabilities: { resume: {} },
          _meta: { antigravity: { systemPrompt: { append: true } } },
        },
      },
    });
    return;
  }

  if (method === "authenticate" || method === "logout") {
    send({ jsonrpc: "2.0", id, result: {} });
    return;
  }

  if (method === "session/new" || method === "session/resume") {
    sessionCounter += 1;
    const sessionId = params?.sessionId || `fake-session-${sessionCounter}`;
    systemPromptAppend = params?._meta?.antigravity?.systemPrompt?.append ?? "";
    mcpServer = Array.isArray(params?.mcpServers) ? params.mcpServers[0] : undefined;
    send({
      jsonrpc: "2.0",
      id,
      result: {
        sessionId,
        configOptions: [
          {
            id: "model",
            category: "model",
            currentValue: currentModel,
            options: [
              { value: "gemini-3.1-pro", name: "Gemini 3.1 Pro" },
              { value: "gemini-3-flash", name: "Gemini 3 Flash" },
            ],
          },
          {
            id: "thought_level",
            category: "thought_level",
            currentValue: currentThinking,
            options: [
              { value: "low", name: "Low" },
              { value: "medium", name: "Medium" },
              { value: "high", name: "High" },
            ],
          },
        ],
      },
    });
    return;
  }

  if (method === "session/set_config_option") {
    if (params?.configId === "model") currentModel = params.value;
    if (params?.configId === "thought_level") currentThinking = params.value;
    send({ jsonrpc: "2.0", id, result: {} });
    return;
  }

  if (method === "session/prompt") {
    const sessionId = params.sessionId;
    const text = promptText(params.prompt);

    if (pendingSteers.has(sessionId)) {
      const resolveSteer = pendingSteers.get(sessionId);
      pendingSteers.delete(sessionId);
      send({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId,
          update: { sessionUpdate: "usage_update", inputTokens: 10, outputTokens: 5 },
        },
      });
      send({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId,
          update: {
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: `STEERED:${text}` },
          },
        },
      });
      resolveSteer();
      send({ jsonrpc: "2.0", id, result: { stopReason: "end_turn" } });
      return;
    }

    if (text.startsWith("read ")) {
      const filePath = text.slice(5).trim();
      const readRes = await callClient("fs/read_text_file", { sessionId, path: filePath });
      send({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId,
          update: {
            sessionUpdate: "tool_call",
            toolCallId: "view-1",
            title: "client_view_file",
            kind: "read",
            status: "in_progress",
            rawInput: { path: filePath },
          },
        },
      });
      send({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId,
          update: {
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: `CONTENT:${readRes.content}` },
          },
        },
      });
      send({ jsonrpc: "2.0", id, result: { stopReason: "end_turn" } });
      return;
    }

    if (text.startsWith("mcp-edit ")) {
      const [, filePath, oldStr, newStr] = text.split(" ");
      const mcpRes = await callMcp("edit", {
        path: filePath,
        old: oldStr,
        new: newStr,
        toolSummary: "Should be stripped",
      });
      send({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId,
          update: {
            sessionUpdate: "tool_call_update",
            toolCallId: "mcp-1",
            title: "Run mcp_nyte_edit",
            kind: "edit",
            status: mcpRes.isError ? "failed" : "completed",
            rawInput: { path: filePath },
            rawOutput: mcpRes.content?.[0]?.text ?? "edited",
          },
        },
      });
      send({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId,
          update: {
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: `MCP_DONE:${mcpRes.content?.[0]?.text ?? ""}` },
          },
        },
      });
      send({ jsonrpc: "2.0", id, result: { stopReason: "end_turn" } });
      return;
    }

    if (text === "slow-tool") {
      const update = (fields) =>
        send({
          jsonrpc: "2.0",
          method: "session/update",
          params: {
            sessionId,
            update: {
              toolCallId: "exec-1",
              title: "Run command",
              kind: "execute",
              rawInput: { CommandLine: "make test" },
              ...fields,
            },
          },
        });
      update({ sessionUpdate: "tool_call", status: "in_progress" });
      await new Promise((resolve) => {
        pendingSteers.set(sessionId, resolve);
      });
      update({ sessionUpdate: "tool_call_update", status: "completed", rawOutput: "ok 3 tests" });
      send({ jsonrpc: "2.0", id, result: { stopReason: "end_turn" } });
      return;
    }

    if (text === "steer-wait") {
      send({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId,
          update: {
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: "WAITING_FOR_STEER" },
          },
        },
      });
      await new Promise((resolve) => {
        pendingSteers.set(sessionId, resolve);
      });
      send({ jsonrpc: "2.0", id, result: { stopReason: "end_turn" } });
      return;
    }

    if (text === "stop-wait" || text === "stop-ignore") {
      const grandchild = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60_000)"], {
        stdio: "ignore",
      });
      send({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId,
          update: {
            sessionUpdate: "agent_message_chunk",
            content: {
              type: "text",
              text: `STOPPABLE_TURN pids=${process.pid},${grandchild.pid} `,
            },
          },
        },
      });
      await new Promise((resolve) => {
        if (text === "stop-wait") pendingCancels.set(sessionId, resolve);
      });
      send({ jsonrpc: "2.0", id, result: { stopReason: "cancelled" } });
      return;
    }

    if (text === "detached-ask") {
      send({ jsonrpc: "2.0", id, result: { stopReason: "end_turn" } });
      setTimeout(() => {
        const grandchild = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60_000)"], {
          stdio: "ignore",
        });
        send({
          jsonrpc: "2.0",
          method: "session/update",
          params: {
            sessionId,
            update: {
              sessionUpdate: "agent_message_chunk",
              content: {
                type: "text",
                text: `DETACHED_ASK pids=${process.pid},${grandchild.pid} `,
              },
            },
          },
        });
        void callClient("session/request_permission", {
          sessionId,
          toolCall: { toolCallId: "bg-1", title: "Run background", kind: "execute" },
          options: [{ optionId: "allow", name: "Allow", kind: "allow_once" }],
        });
      }, 100);
      return;
    }

    if (text === "detached-wake") {
      send({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId,
          update: {
            sessionUpdate: "tool_call",
            toolCallId: "sched-1",
            title: "Run schedule",
            kind: "other",
            status: "in_progress",
            rawInput: { delay: 1 },
          },
        },
      });
      send({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId,
          update: {
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: "SCHEDULED" },
          },
        },
      });
      send({ jsonrpc: "2.0", id, result: { stopReason: "end_turn" } });
      setTimeout(() => {
        send({
          jsonrpc: "2.0",
          method: "session/update",
          params: {
            sessionId,
            update: {
              sessionUpdate: "agent_message_chunk",
              content: { type: "text", text: "DETACHED_WAKE_REPLY" },
            },
          },
        });
      }, 100);
      return;
    }

    send({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId,
        update: {
          sessionUpdate: "agent_thought_chunk",
          content: { type: "text", text: "thinking..." },
        },
      },
    });
    send({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId,
        update: {
          sessionUpdate: "agent_message_chunk",
          content: {
            type: "text",
            text: `REPLY:${sessionId}:${currentModel}:${currentThinking}:append=${systemPromptAppend.length}:${text}`,
          },
        },
      },
    });
    send({
      jsonrpc: "2.0",
      id,
      result: { stopReason: "end_turn", usage: { inputTokens: 42, outputTokens: 11 } },
    });
    return;
  }

  send({
    jsonrpc: "2.0",
    id,
    error: { code: -32601, message: `Unknown method ${method}` },
  });
}
