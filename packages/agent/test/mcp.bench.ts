import { execFile } from "node:child_process";
import { createServer } from "node:http";
import type { IncomingMessage, Server as HttpServer, ServerResponse } from "node:http";
import { join } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { test } from "vitest";
import { connect, extensionHost } from "@nyte-ai/sdk/server";
import type {
  Answering,
  ExtensionHost,
  ExtensionsMCPView,
  Server,
  ServerSocket,
} from "@nyte-ai/sdk/server";
import { followMcp } from "../src/extensions/mcp.ts";

const execFileAsync = promisify(execFile);

const FAKE_STDIO_FIXTURE = join(import.meta.dirname, "fixtures", "fake-mcp-server.mjs");
const EXTENSIONS_DIR = join(import.meta.dirname, "..", "src", "extensions");
const SERVER_COUNT = 20;
const TOOLS_PER_SERVER = 50;
const MIB = 1024 * 1024;

type SocketListenerArgs =
  | readonly ["open", () => void]
  | readonly ["close", () => void]
  | readonly ["message", (event: { readonly data: unknown }) => void];

interface RpcRequest {
  readonly id?: number | string;
  readonly method?: string;
  readonly params?: Record<string, unknown>;
}

interface BenchToolSpec {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: {
    readonly type: "object";
    readonly properties: Record<string, { readonly type: string; readonly description?: string }>;
  };
  readonly annotations?: { readonly readOnlyHint?: boolean };
}

interface ColdStartSample {
  readonly ms: number;
  readonly rss: number;
  readonly heapUsed: number;
}

interface MemorySample {
  readonly rss: number;
  readonly heapUsed: number;
  readonly external: number;
  readonly rssDelta: number;
  readonly heapUsedDelta: number;
}

interface McpHarness {
  readonly host: ExtensionHost;
  readonly server: Server;
  readonly answering: Answering<{ output: string }>;
  close(): Promise<void>;
}

function jsonObject(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;

  const entries: [string, unknown][] = [];

  for (const [key, item] of Object.entries(value)) entries.push([key, item]);

  return Object.fromEntries(entries);
}

function parseRpcRequest(raw: unknown): RpcRequest {
  const object = jsonObject(raw);

  if (object === undefined) return {};

  const id =
    typeof object["id"] === "number" || typeof object["id"] === "string" ? object["id"] : undefined;
  const method = typeof object["method"] === "string" ? object["method"] : undefined;
  const params = jsonObject(object["params"]);

  return { id, method, params };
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

async function startMcpHttpServer(
  serverName: string,
  tools: readonly BenchToolSpec[],
): Promise<{ readonly server: HttpServer; readonly url: string }> {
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
          const version =
            typeof rpc.params?.["protocolVersion"] === "string"
              ? rpc.params["protocolVersion"]
              : "2025-06-18";

          sendJsonRpc(
            res,
            {
              id: rpc.id,
              result: {
                protocolVersion: version,
                capabilities: { tools: {} },
                serverInfo: { name: serverName, version: "1" },
              },
            },
            { "mcp-session-id": `${serverName}-session` },
          );
          break;
        }
        case "tools/list":
          sendJsonRpc(res, { id: rpc.id, result: { tools } });
          break;
        case "tools/call": {
          const args = jsonObject(rpc.params?.["arguments"]);
          const text = typeof args?.["text"] === "string" ? args["text"] : "";

          sendJsonRpc(res, {
            id: rpc.id,
            result: { content: [{ type: "text", text: `echo: ${text}` }] },
          });
          break;
        }
        default:
          sendJsonRpc(res, {
            id: rpc.id,
            error: { code: -32_601, message: "method not found" },
          });
      }
    })().catch((error: unknown) => {
      if (!res.headersSent) res.writeHead(500, { "content-type": "text/plain" });
      res.end(error instanceof Error ? error.message : String(error));
    });
  });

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

  return { server, url: `http://127.0.0.1:${address.port}/mcp` };
}

async function closeHttpServer(server: HttpServer): Promise<void> {
  if (!server.listening) return;

  server.closeAllConnections();
  await new Promise<void>((resolve, reject) => {
    server.close((error) => {
      if (error !== undefined) reject(error);
      else resolve();
    });
  });
}

async function connectMcpHarness(servers: readonly ExtensionsMCPView[]): Promise<McpHarness> {
  const expected = new Set(servers.map((entry) => `mcp__${entry.name}`));
  const registered = new Set<string>();
  const ready = Promise.withResolvers<void>();
  const messageListeners = new Set<(event: { readonly data: unknown }) => void>();
  const closeListeners = new Set<() => void>();
  let socketClosed = false;

  const deliver = (frame: object): void => {
    queueMicrotask(() => {
      if (socketClosed) return;
      const data = JSON.stringify(frame);

      for (const listener of messageListeners) listener({ data });
    });
  };

  const socket: ServerSocket = {
    get readyState() {
      return socketClosed ? 3 : 1;
    },
    send(raw) {
      if (socketClosed || typeof raw !== "string") return;
      const frame = jsonObject(JSON.parse(raw));

      if (frame === undefined || frame["type"] !== "request") return;

      const id = typeof frame["id"] === "string" ? frame["id"] : undefined;
      const method = typeof frame["method"] === "string" ? frame["method"] : undefined;
      const params = jsonObject(frame["params"]);

      if (id === undefined || method === undefined) return;

      if (method === "mcp.watch") {
        deliver({ type: "event", id, event: { servers } });

        return;
      }

      if (method === "mcp.report") {
        deliver({ type: "response", id, result: {} });
        if (params?.["state"] === "failed") {
          const name = typeof params["name"] === "string" ? params["name"] : "unknown";
          const detail = typeof params["error"] === "string" ? params["error"] : "failed";

          ready.reject(new Error(`MCP server ${name} failed to connect: ${detail}`));
        }

        return;
      }

      if (method === "extensions.register") {
        deliver({ type: "event", id, event: { settings: {} } });
        const name = typeof params?.["name"] === "string" ? params["name"] : undefined;

        if (name !== undefined && expected.has(name)) {
          registered.add(name);
          if (registered.size === expected.size) ready.resolve();
        }
      }
    },
    close() {
      if (socketClosed) return;
      socketClosed = true;
      for (const listener of closeListeners) listener();
    },
    addEventListener(...args: SocketListenerArgs) {
      if (args[0] === "message") messageListeners.add(args[1]);
      else if (args[0] === "close") closeListeners.add(args[1]);
    },
  };

  const host = extensionHost([]);
  const server = connect(socket, { extension: host.service });
  const stop = new AbortController();
  const callSignal = new AbortController().signal;
  const hosted = Promise.all([
    host.register(server, stop.signal),
    followMcp(server, host, "bench", stop.signal).catch(() => undefined),
  ]);

  const close = async (): Promise<void> => {
    stop.abort();
    await hosted;
    server.close();
  };

  try {
    await ready.promise;
  } catch (error) {
    await close();
    throw error;
  }

  return {
    host,
    server,
    answering: { signal: callSignal, server, emit: () => undefined },
    close,
  };
}

function makeTools(serverIndex: number, count: number): BenchToolSpec[] {
  return Array.from({ length: count }, (_, toolIndex) => ({
    name: `tool_${String(toolIndex).padStart(2, "0")}`,
    description: `Benchmark tool ${toolIndex} on server ${serverIndex}.`,
    inputSchema: {
      type: "object",
      properties: {
        text: { type: "string", description: "Payload text to process." },
        limit: { type: "number", description: "Maximum number of items." },
        verbose: { type: "boolean", description: "Include detailed diagnostics." },
      },
    },
    annotations: { readOnlyHint: true },
  }));
}

function formatMiB(bytes: number): string {
  return `${(bytes / MIB).toFixed(2)} MiB`;
}

function buildColdStartScript(): string {
  const browserUrl = JSON.stringify(pathToFileURL(join(EXTENSIONS_DIR, "browser.ts")).href);
  const canvasUrl = JSON.stringify(pathToFileURL(join(EXTENSIONS_DIR, "canvas.ts")).href);
  const secretsUrl = JSON.stringify(pathToFileURL(join(EXTENSIONS_DIR, "secrets.ts")).href);
  const mcpUrl = JSON.stringify(pathToFileURL(join(EXTENSIONS_DIR, "mcp.ts")).href);

  return [
    'import { performance } from "node:perf_hooks";',
    "const t0 = performance.now();",
    "const [browser, canvas, secrets, mcp] = await Promise.all([",
    `  import(${browserUrl}),`,
    `  import(${canvasUrl}),`,
    `  import(${secretsUrl}),`,
    `  import(${mcpUrl}),`,
    "]);",
    "const ms = performance.now() - t0;",
    'if (typeof browser.browserExtension !== "function" || typeof canvas.canvasExtension !== "function" || typeof secrets.secretsExtension !== "function" || typeof mcp.followMcp !== "function") {',
    '  throw new Error("Missing expected extension export.");',
    "}",
    "const mem = process.memoryUsage();",
    "process.stdout.write(JSON.stringify({ ms, rss: mem.rss, heapUsed: mem.heapUsed }));",
  ].join("\n");
}

function parseColdStartSample(raw: string): ColdStartSample {
  const parsed = jsonObject(JSON.parse(raw));

  if (
    parsed === undefined ||
    typeof parsed["ms"] !== "number" ||
    typeof parsed["rss"] !== "number" ||
    typeof parsed["heapUsed"] !== "number"
  ) {
    throw new Error(`Unexpected cold start output: ${raw}`);
  }

  return { ms: parsed["ms"], rss: parsed["rss"], heapUsed: parsed["heapUsed"] };
}

test("MCP tool-call round trip (stdio vs HTTP)", async ({ bench }) => {
  const started = await startMcpHttpServer("bench-http", [
    {
      name: "echo",
      description: "Echo text back.",
      inputSchema: { type: "object", properties: { text: { type: "string" } } },
      annotations: { readOnlyHint: true },
    },
  ]);

  let harness: McpHarness | undefined;

  try {
    harness = await connectMcpHarness([
      {
        name: "bench_stdio",
        command: process.execPath,
        args: [FAKE_STDIO_FIXTURE],
        state: "off",
        tools: [],
      },
      {
        name: "bench_http",
        url: started.url,
        state: "off",
        tools: [],
      },
    ]);

    const active = harness;

    await bench.compare(
      bench("stdio (followMcp -> fake-mcp-server.mjs)", async () => {
        const answer = await active.host.service["extension.tool"](
          {
            extension: "mcp__bench_stdio",
            tool: "mcp__bench_stdio__echo_back",
            input: { text: "ping" },
            chat: "chat_bench",
            run: "run_bench",
            call: "call_stdio",
          },
          active.answering,
        );

        if (answer.output !== "echo: ping") {
          throw new Error(`Unexpected stdio output: ${answer.output}`);
        }
      }),
      bench("HTTP (followMcp -> loopback MCP)", async () => {
        const answer = await active.host.service["extension.tool"](
          {
            extension: "mcp__bench_http",
            tool: "mcp__bench_http__echo",
            input: { text: "ping" },
            chat: "chat_bench",
            run: "run_bench",
            call: "call_http",
          },
          active.answering,
        );

        if (answer.output !== "echo: ping") {
          throw new Error(`Unexpected HTTP output: ${answer.output}`);
        }
      }),
      { iterations: 200, warmupIterations: 20, warmupTime: 0, time: 0 },
    );
  } finally {
    await harness?.close();
    await closeHttpServer(started.server);
  }
}, 20_000);

test("Extensions cold start import (browser + canvas + secrets + mcp)", async ({ bench }) => {
  const iterations = 5;
  const coldStartScript = buildColdStartScript();
  const samples: ColdStartSample[] = [];

  await bench("fresh Node import (browser + canvas + secrets + mcp)", async () => {
    const { stdout } = await execFileAsync(
      process.execPath,
      ["--input-type=module", "-e", coldStartScript],
      { timeout: 10_000 },
    );

    samples.push(parseColdStartSample(stdout));
  }).run({ iterations, warmupIterations: 1, warmupTime: 0, time: 0 });

  const measured = samples.slice(-iterations);

  if (measured.length > 0) {
    const sortedMs = measured.map((sample) => sample.ms).toSorted((a, b) => a - b);
    const medianMs = sortedMs[Math.floor(sortedMs.length / 2)] ?? 0;
    const meanRss = measured.reduce((sum, sample) => sum + sample.rss, 0) / measured.length;
    const meanHeap = measured.reduce((sum, sample) => sum + sample.heapUsed, 0) / measured.length;

    process.stdout.write(
      `[bench:cold-start] n=${measured.length} medianImport=${medianMs.toFixed(2)}ms meanRss=${formatMiB(meanRss)} meanHeapUsed=${formatMiB(meanHeap)}\n`,
    );
  }
}, 20_000);

test("Worker RSS with N=20 MCP servers x 50 tools", async ({ bench }) => {
  const servers: HttpServer[] = [];
  const views: ExtensionsMCPView[] = [];
  const samples: MemorySample[] = [];

  try {
    for (let index = 0; index < SERVER_COUNT; index += 1) {
      const name = `srv_${String(index).padStart(2, "0")}`;
      const started = await startMcpHttpServer(name, makeTools(index, TOOLS_PER_SERVER));

      servers.push(started.server);
      views.push({ name, url: started.url, state: "off", tools: [] });
    }

    const baseline = process.memoryUsage();

    await bench("connect 20 MCP servers x 50 tools (followMcp)", async () => {
      const active = await connectMcpHarness(views);

      try {
        const answer = await active.host.service["extension.tool"](
          {
            extension: "mcp__srv_00",
            tool: "mcp__srv_00__tool_00",
            input: { text: "ok" },
            chat: "chat_bench",
            run: "run_bench",
            call: "call_n_servers",
          },
          active.answering,
        );

        if (answer.output !== "echo: ok") {
          throw new Error(`Unexpected N-server tool output: ${answer.output}`);
        }

        const current = process.memoryUsage();

        samples.push({
          rss: current.rss,
          heapUsed: current.heapUsed,
          external: current.external,
          rssDelta: current.rss - baseline.rss,
          heapUsedDelta: current.heapUsed - baseline.heapUsed,
        });
      } finally {
        await active.close();
      }
    }).run({ iterations: 3, warmupIterations: 1, warmupTime: 0, time: 0 });

    if (samples.length > 0) {
      const peakRss = Math.max(...samples.map((sample) => sample.rss));
      const peakHeapUsed = Math.max(...samples.map((sample) => sample.heapUsed));
      const peakExternal = Math.max(...samples.map((sample) => sample.external));
      const maxRssDelta = Math.max(...samples.map((sample) => sample.rssDelta));
      const maxHeapDelta = Math.max(...samples.map((sample) => sample.heapUsedDelta));

      process.stdout.write(
        `[bench:n-servers] servers=${SERVER_COUNT} toolsPerServer=${TOOLS_PER_SERVER} peakRss=${formatMiB(peakRss)} (delta ${formatMiB(maxRssDelta)}) peakHeapUsed=${formatMiB(peakHeapUsed)} (delta ${formatMiB(maxHeapDelta)}) peakExternal=${formatMiB(peakExternal)}\n`,
      );
    }
  } finally {
    await Promise.allSettled(servers.map((server) => closeHttpServer(server)));
  }
}, 20_000);
