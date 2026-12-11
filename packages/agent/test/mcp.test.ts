import { randomUUIDv7 } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { IncomingMessage, Server as HttpServer, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { afterAll, beforeAll, expect, test } from "vitest";
import { extensionHost } from "@nyte-ai/sdk/server";
import type { ChatsMessage, ExtensionsMCPState, IdChat, IdRun, Server } from "@nyte-ai/sdk/server";
import { dial } from "@nyte-ai/sdk/server/node";
import { SERVER_START_MS, startServer } from "@nyte-ai/sdk/server/testing";
import type { TestServer } from "@nyte-ai/sdk/server/testing";
import { followMcp } from "../src/extensions/mcp.ts";

const EDGE_FIXTURE = join(import.meta.dirname, "fixtures", "mcp-edge-server.mjs");
const FAKE_FIXTURE = join(import.meta.dirname, "fixtures", "fake-mcp-server.mjs");
const POLL = { timeout: 10_000 };

interface Harness {
  readonly rig: TestServer;
  readonly engine: Server;
  readonly hosted: Promise<unknown>;
  readonly tempDir: string;
}

const stopping = new AbortController();
const openHttpServers = new Set<HttpServer>();
const trackedPidFiles: string[] = [];

let harness: Harness | undefined;

function active(): Harness {
  if (harness === undefined) throw new Error("Test server did not start.");

  return harness;
}

interface RpcRequest {
  readonly id?: number | string;
  readonly method?: string;
  readonly params?: Record<string, unknown>;
}

interface FakeHttpMcpOptions {
  readonly format?: "json" | "crlf-sse";
  readonly onInit?: (req: IncomingMessage) => void;
  readonly tools:
    | readonly Record<string, unknown>[]
    | ((req: IncomingMessage) => readonly Record<string, unknown>[]);
  readonly onCall: (rpc: RpcRequest, req: IncomingMessage, res: ServerResponse) => void;
}

function jsonObject(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;

  return Object.fromEntries(Object.entries(value));
}

function parseRpcRequest(raw: unknown): RpcRequest {
  const object = jsonObject(raw);

  if (object === undefined) return {};

  const id =
    typeof object["id"] === "number" || typeof object["id"] === "string" ? object["id"] : undefined;
  const method = typeof object["method"] === "string" ? object["method"] : undefined;

  return { id, method, params: jsonObject(object["params"]) };
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];

  for await (const chunk of req) {
    if (typeof chunk === "string") chunks.push(Buffer.from(chunk));
    else if (Buffer.isBuffer(chunk)) chunks.push(chunk);
  }

  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function sendJsonRpc(
  res: ServerResponse,
  payload: Record<string, unknown>,
  extraHeaders: Record<string, string> = {},
): void {
  res.writeHead(200, { "content-type": "application/json", ...extraHeaders });
  res.end(JSON.stringify({ jsonrpc: "2.0", ...payload }));
}

function sendCrlfSseRpc(
  res: ServerResponse,
  payload: Record<string, unknown>,
  extraHeaders: Record<string, string> = {},
): void {
  res.writeHead(200, { "content-type": "text/event-stream", ...extraHeaders });
  res.end(`event: message\r\ndata: ${JSON.stringify({ jsonrpc: "2.0", ...payload })}\r\n\r\n`);
}

async function closeHttpServer(server: HttpServer): Promise<void> {
  openHttpServers.delete(server);
  if (!server.listening) return;

  server.closeAllConnections();
  await new Promise<void>((resolve, reject) => {
    server.close((error) => {
      if (error !== undefined) reject(error);
      else resolve();
    });
  });
}

async function startFakeHttpMcp(
  options: FakeHttpMcpOptions,
): Promise<{ readonly baseUrl: string; readonly close: () => Promise<void> }> {
  const send = options.format === "crlf-sse" ? sendCrlfSseRpc : sendJsonRpc;
  const server = createServer((req, res) => {
    void (async () => {
      if (req.method === "GET") {
        res.writeHead(405).end();

        return;
      }
      if (req.method === "DELETE") {
        res.writeHead(204).end();

        return;
      }

      const rpc = parseRpcRequest(await readJsonBody(req));

      if (rpc.id === undefined) {
        res.writeHead(202).end();

        return;
      }

      switch (rpc.method) {
        case "initialize": {
          options.onInit?.(req);
          const protocolVersion =
            typeof rpc.params?.["protocolVersion"] === "string"
              ? rpc.params["protocolVersion"]
              : "2025-06-18";

          send(
            res,
            {
              id: rpc.id,
              result: {
                protocolVersion,
                capabilities: { tools: {} },
                serverInfo: { name: "test-http", version: "1" },
              },
            },
            { "mcp-session-id": `session-${req.url ?? "/"}` },
          );
          break;
        }
        case "tools/list": {
          const tools = typeof options.tools === "function" ? options.tools(req) : options.tools;

          send(res, { id: rpc.id, result: { tools } });
          break;
        }
        case "tools/call":
          options.onCall(rpc, req, res);
          break;
        default:
          send(res, { id: rpc.id, error: { code: -32_601, message: "method not found" } });
      }
    })().catch((error: unknown) => {
      if (!res.headersSent) res.writeHead(500, { "content-type": "text/plain" });
      res.end(error instanceof Error ? error.message : String(error));
    });
  });

  openHttpServers.add(server);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });

  const address = server.address();

  if (address === null || typeof address === "string") {
    throw new Error("Expected HTTP server to listen on an IPv4 port.");
  }

  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () => closeHttpServer(server),
  };
}

function pidErrorCode(pid: number): string | undefined {
  try {
    process.kill(pid, 0);

    return undefined;
  } catch (error: unknown) {
    if (error instanceof Error && "code" in error && typeof error.code === "string") {
      return error.code;
    }

    throw error;
  }
}

function forceKillPid(pid: number): void {
  if (!Number.isInteger(pid) || pid <= 0) return;

  try {
    process.kill(pid, "SIGKILL");
  } catch (error: unknown) {
    if (!(error instanceof Error && "code" in error && error.code === "ESRCH")) throw error;
  }
}

function killTrackedPidFiles(): void {
  for (const file of trackedPidFiles) {
    if (!existsSync(file)) continue;

    for (const line of readFileSync(file, "utf8").split("\n")) {
      const pid = Number(line.trim());

      if (Number.isInteger(pid) && pid > 0) forceKillPid(pid);
    }
  }
}

async function toolNames(): Promise<string[]> {
  const { tools } = await active().engine.call("tools.list", {});

  return tools.flatMap((tool) => (tool.extension === undefined ? [] : [tool.name]));
}

async function mcpState(name: string): Promise<ExtensionsMCPState | undefined> {
  const { servers } = await active().rig.server.call("mcp.list", {});

  return servers.find((server) => server.name === name)?.state;
}

async function removeMcp(name: string): Promise<void> {
  await active()
    .rig.server.call("mcp.remove", { name })
    .catch(() => undefined);
}

async function callTool(
  tool: string,
  input: Record<string, unknown>,
  started?: (chat: IdChat, run: IdRun) => void,
): Promise<{ readonly chat: IdChat; readonly run: IdRun; readonly result: ChatsMessage }> {
  const { rig, engine } = active();
  const chat: IdChat = `chat_${randomUUIDv7()}`;

  await rig.server.call("chats.create", { id: chat });
  await rig.server.call("chats.send", { chat, id: `entry_${randomUUIDv7()}`, text: "go" });

  const claim = new AbortController();

  try {
    for await (const claimed of engine.watch(
      "runs.claim",
      { wait: true },
      { signal: claim.signal },
    )) {
      const run = claimed.run.id;

      try {
        await engine.call("runs.append", {
          run,
          id: `entry_${randomUUIDv7()}`,
          parts: [{ type: "tool_call", id: "c1", name: tool, input }],
        });

        const answer = engine.call("tools.call", { run, call: "c1" });
        started?.(chat, run);
        const { entry } = await answer;

        return { chat, run, result: entry.message };
      } finally {
        await engine.call("runs.finish", { run }).catch(() => undefined);
      }
    }
  } finally {
    claim.abort();
  }

  throw new Error("runs.claim ended without a run.");
}

beforeAll(async () => {
  const rig = await startServer();
  const tempDir = mkdtempSync(join(tmpdir(), "nyte-mcp-test-"));
  const host = extensionHost([]);
  const worker = dial(rig.engineSocket, { extension: host.service });
  const engine = dial(rig.engineSocket);
  const hosted = Promise.all([
    host.register(worker, stopping.signal),
    followMcp(worker, host, "test", stopping.signal).catch(() => undefined),
  ]).finally(() => worker.close());

  harness = { rig, engine, hosted, tempDir };
}, SERVER_START_MS);

afterAll(async () => {
  stopping.abort();
  if (harness !== undefined) {
    await harness.hosted;
    harness.engine.close();
    await harness.rig.stop();
    rmSync(harness.tempDir, { recursive: true, force: true });
  }

  await Promise.allSettled([...openHttpServers].map((server) => closeHttpServer(server)));
  killTrackedPidFiles();
});

test("multi-key env and headers do not restart connected MCP servers across mcp.watch re-emissions", async () => {
  const { rig, tempDir } = active();
  const bootLog = join(tempDir, "stable-boot.log");
  let stableInitCount = 0;
  let seenHeaders: IncomingMessage["headers"] | undefined;

  const http = await startFakeHttpMcp({
    onInit(req) {
      if (req.url === "/stable") {
        stableInitCount += 1;
        seenHeaders = req.headers;
      }
    },
    tools: (req) => [
      {
        name: req.url === "/stable" ? "ping" : "probe_ping",
        description: "Ping.",
        inputSchema: { type: "object", properties: {} },
        annotations: { readOnlyHint: true },
      },
    ],
    onCall(rpc, req, res) {
      sendJsonRpc(res, {
        id: rpc.id,
        result: { content: [{ type: "text", text: req.url === "/stable" ? "pong" : "probe-ok" }] },
      });
    },
  });

  try {
    await rig.server.call("mcp.add", {
      name: "stable_stdio",
      command: process.execPath,
      args: [EDGE_FIXTURE, "stable"],
      env: {
        ALPHA: "1",
        BETA: "2",
        GAMMA: "3",
        DELTA: "4",
        EPSILON: "5",
        BOOT_LOG: bootLog,
      },
    });
    await rig.server.call("mcp.add", {
      name: "stable_http",
      url: `${http.baseUrl}/stable`,
      headers: {
        "x-alpha": "1",
        "x-beta": "2",
        "x-gamma": "3",
        "x-delta": "4",
        "x-epsilon": "5",
      },
    });

    await expect.poll(() => mcpState("stable_stdio"), POLL).toBe("connected");
    await expect.poll(() => mcpState("stable_http"), POLL).toBe("connected");

    const first = await callTool("mcp_stable_stdio_whoami", {});
    const initialPid = first.result.parts[0]?.text?.trim() ?? "";

    expect(Number.isInteger(Number(initialPid)) && Number(initialPid) > 0).toBe(true);
    expect(stableInitCount).toBe(1);
    expect(seenHeaders).toMatchObject({
      "x-alpha": "1",
      "x-beta": "2",
      "x-gamma": "3",
      "x-delta": "4",
      "x-epsilon": "5",
    });

    for (let round = 0; round < 6; round += 1) {
      await rig.server.call("mcp.add", { name: "probe", url: `${http.baseUrl}/probe` });
      await expect.poll(() => mcpState("probe"), POLL).toBe("connected");

      await rig.server.call("mcp.remove", { name: "probe" });
      await expect.poll(toolNames, POLL).not.toContain("mcp_probe_probe_ping");
    }

    const after = await callTool("mcp_stable_stdio_whoami", {});
    const bootedPids = readFileSync(bootLog, "utf8").trim().split("\n").filter(Boolean);
    const httpCall = await callTool("mcp_stable_http_ping", {});

    expect(after.result.parts[0]?.text?.trim()).toBe(initialPid);
    expect(bootedPids).toEqual([initialPid]);
    expect(stableInitCount).toBe(1);
    expect(httpCall.result.outcome ?? "ok").toBe("ok");
    expect(httpCall.result.parts[0]?.text).toBe("pong");
  } finally {
    await removeMcp("probe");
    await removeMcp("stable_stdio");
    await removeMcp("stable_http");
    await http.close();
  }
}, 30_000);

test("EPIPE on child stdin does not crash the worker and healthy MCP servers keep running", async () => {
  const { rig, tempDir } = active();
  const pidFile = join(tempDir, "epipe.pid");

  trackedPidFiles.push(pidFile);

  const uncaught: unknown[] = [];
  const onUncaughtException = (error: Error): void => {
    uncaught.push(error);
  };
  const onUnhandledRejection = (reason: unknown): void => {
    uncaught.push(reason);
  };

  process.on("uncaughtException", onUncaughtException);
  process.on("unhandledRejection", onUnhandledRejection);

  try {
    await rig.server.call("mcp.add", {
      name: "healthy_stdio",
      command: process.execPath,
      args: [FAKE_FIXTURE],
    });
    await rig.server.call("mcp.add", {
      name: "epipe_stdio",
      command: process.execPath,
      args: [EDGE_FIXTURE, "close-stdin"],
      env: { PID_FILE: pidFile },
    });

    await expect.poll(() => mcpState("healthy_stdio"), POLL).toBe("connected");
    await expect.poll(() => mcpState("epipe_stdio"), POLL).toBe("connected");

    const failed = await callTool("mcp_epipe_stdio_boom", { payload: "x".repeat(64 * 1024) });

    expect(uncaught).toEqual([]);
    expect(failed.result.outcome).toBe("unknown");

    const healthy = await callTool("mcp_healthy_stdio_echo_back", { text: "still alive" });

    expect(healthy.result.outcome ?? "ok").toBe("ok");
    expect(healthy.result.parts[0]?.text).toBe("echo: still alive");
    expect(uncaught).toEqual([]);
  } finally {
    process.off("uncaughtException", onUncaughtException);
    process.off("unhandledRejection", onUnhandledRejection);
    await removeMcp("epipe_stdio");
    await removeMcp("healthy_stdio");
  }
}, 15_000);

test("removing a stdio MCP server kills its entire process tree including grandchildren", async () => {
  const { rig, tempDir } = active();
  const pidFile = join(tempDir, "grandchild.pid");

  trackedPidFiles.push(pidFile);

  let childPid = 0;
  let grandchildPid = 0;

  try {
    await rig.server.call("mcp.add", {
      name: "tree_stdio",
      command: process.execPath,
      args: [EDGE_FIXTURE, "grandchild"],
      env: { PID_FILE: pidFile },
    });

    await expect.poll(() => mcpState("tree_stdio"), POLL).toBe("connected");

    const { result } = await callTool("mcp_tree_stdio_grandchild_pid", {});
    const [rawChild, rawGrandchild] = (result.parts[0]?.text?.trim() ?? "").split(/\s+/u);

    childPid = Number(rawChild);
    grandchildPid = Number(rawGrandchild);
    expect(Number.isInteger(childPid) && childPid > 0).toBe(true);
    expect(Number.isInteger(grandchildPid) && grandchildPid > 0).toBe(true);
    expect(pidErrorCode(childPid)).toBeUndefined();
    expect(pidErrorCode(grandchildPid)).toBeUndefined();

    await rig.server.call("mcp.remove", { name: "tree_stdio" });

    await expect.poll(() => pidErrorCode(childPid), POLL).toBe("ESRCH");
    await expect.poll(() => pidErrorCode(grandchildPid), POLL).toBe("ESRCH");
    await expect.poll(toolNames, POLL).not.toContain("mcp_tree_stdio_grandchild_pid");
  } finally {
    await removeMcp("tree_stdio");
    if (childPid > 0) forceKillPid(childPid);
    if (grandchildPid > 0) forceKillPid(grandchildPid);
  }
}, 20_000);

test("HTTP MCP transport parses CRLF-delimited SSE responses", async () => {
  const http = await startFakeHttpMcp({
    format: "crlf-sse",
    tools: [
      {
        name: "greet",
        description: "Greet over CRLF SSE.",
        inputSchema: { type: "object", properties: { name: { type: "string" } } },
        annotations: { readOnlyHint: true },
      },
    ],
    onCall(rpc, _req, res) {
      const args = jsonObject(rpc.params?.["arguments"]);
      const who = typeof args?.["name"] === "string" ? args["name"] : "world";

      sendCrlfSseRpc(res, {
        id: rpc.id,
        result: { content: [{ type: "text", text: `hello ${who}` }] },
      });
    },
  });

  try {
    await active().rig.server.call("mcp.add", { name: "crlf_http", url: `${http.baseUrl}/mcp` });
    await expect.poll(() => mcpState("crlf_http"), POLL).toBe("connected");

    const { result } = await callTool("mcp_crlf_http_greet", { name: "nyte" });

    expect(result.outcome ?? "ok").toBe("ok");
    expect(result.parts[0]?.text).toBe("hello nyte");
  } finally {
    await removeMcp("crlf_http");
    await http.close();
  }
}, 15_000);

test("HTTP MCP transport settles with unknown instead of hanging when an SSE stream ends without answering", async () => {
  const http = await startFakeHttpMcp({
    tools: [
      {
        name: "silent",
        description: "Closes the SSE stream without sending a response.",
        inputSchema: { type: "object", properties: {} },
      },
    ],
    onCall(_rpc, _req, res) {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.end(": keepalive\r\n\r\n");
    },
  });

  try {
    await active().rig.server.call("mcp.add", {
      name: "empty_sse_http",
      url: `${http.baseUrl}/mcp`,
    });
    await expect.poll(() => mcpState("empty_sse_http"), POLL).toBe("connected");

    const { result } = await callTool("mcp_empty_sse_http_silent", {});

    expect(result.outcome).toBe("unknown");
  } finally {
    await removeMcp("empty_sse_http");
    await http.close();
  }
}, 10_000);

test("Stop waits for stdio work to exit and marks interrupted sibling calls unknown", async () => {
  const { rig, tempDir } = active();
  const pidFile = join(tempDir, "stop.pid");
  const pids = () =>
    existsSync(pidFile) ? readFileSync(pidFile, "utf8").trim().split("\n").map(Number) : [];
  const started = Promise.withResolvers<{ chat: IdChat; run: IdRun }>();
  trackedPidFiles.push(pidFile);
  try {
    await rig.server.call("mcp.add", {
      name: "stop_stdio",
      command: process.execPath,
      args: [EDGE_FIXTURE, "ignore-cancel"],
      env: { PID_FILE: pidFile },
    });
    await expect.poll(() => mcpState("stop_stdio"), POLL).toBe("connected");
    const first = callTool("mcp_stop_stdio_do_work", {}, (chat, run) =>
      started.resolve({ chat, run }),
    );
    await expect.poll(pids, POLL).toHaveLength(1);
    const sibling = callTool("mcp_stop_stdio_do_work", {});
    await expect.poll(pids, POLL).toHaveLength(2);
    await rig.server.call("runs.stop", await started.promise);
    const atStop = pids().map(pidErrorCode);
    const [stopped, interrupted] = await Promise.all([first, sibling]);
    expect(atStop).toEqual(["ESRCH", "ESRCH"]);
    expect(stopped.result.outcome).toBe("stopped");
    expect(interrupted.result.outcome).toBe("unknown");
    await expect.poll(() => mcpState("stop_stdio"), POLL).toBe("connected");
  } finally {
    await removeMcp("stop_stdio");
    for (const pid of pids()) forceKillPid(pid);
  }
}, 20_000);

test("stdio MCP server exiting mid-call answers unknown and reaps its child", async () => {
  const pidFile = join(active().tempDir, "crash.pid");
  trackedPidFiles.push(pidFile);
  try {
    await active().rig.server.call("mcp.add", {
      name: "crash_stdio",
      command: process.execPath,
      args: [EDGE_FIXTURE, "crash-on-call"],
      env: { PID_FILE: pidFile },
    });
    await expect.poll(() => mcpState("crash_stdio"), POLL).toBe("connected");

    const { result } = await callTool("mcp_crash_stdio_do_work", {});

    expect(result.outcome).toBe("unknown");
    expect(pidErrorCode(Number(readFileSync(pidFile, "utf8")))).toBe("ESRCH");
  } finally {
    await removeMcp("crash_stdio");
    if (existsSync(pidFile)) forceKillPid(Number(readFileSync(pidFile, "utf8")));
  }
}, 15_000);

test("HTTP MCP server dropping the socket mid-call answers unknown", async () => {
  const http = await startFakeHttpMcp({
    tools: [
      {
        name: "do_work",
        description: "Destroys the TCP socket before answering.",
        inputSchema: { type: "object", properties: {} },
      },
    ],
    onCall(_rpc, req) {
      req.socket.destroy();
    },
  });

  try {
    await active().rig.server.call("mcp.add", { name: "drop_http", url: `${http.baseUrl}/mcp` });
    await expect.poll(() => mcpState("drop_http"), POLL).toBe("connected");

    const { result } = await callTool("mcp_drop_http_do_work", {});

    expect(result.outcome).toBe("unknown");
  } finally {
    await removeMcp("drop_http");
    await http.close();
  }
}, 15_000);
