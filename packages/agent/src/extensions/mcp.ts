import { AsyncLocalStorage } from "node:async_hooks";
import { execFile } from "node:child_process";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import type { CallToolResultSchema, JSONRPCMessage } from "@modelcontextprotocol/sdk/types.js";
import type { jsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/types.js";
import type { Events, ExtensionHost, ExtensionsTool, Server } from "@nyte-ai/sdk/server";

type Kept = Events<"mcp.watch">["servers"][number];
type ContentBlock = ReturnType<typeof CallToolResultSchema.parse>["content"][number];
type Sdk = Awaited<ReturnType<typeof loadSdk>>;

const BROKEN_PIPE =
  /^(?:EPIPE|ECONNRESET|ERR_STREAM_(?:DESTROYED|WRITE_AFTER_END|PREMATURE_CLOSE))$/u;
const execFileAsync = promisify(execFile);
const postId = new AsyncLocalStorage<string | number | undefined>();
let sdkPromise: Promise<Sdk> | undefined;
let cachedEnv: Record<string, string> | undefined;

async function loadSdk() {
  const [c, s, h, t, a] = await Promise.all([
    import("@modelcontextprotocol/sdk/client/index.js"),
    import("@modelcontextprotocol/sdk/client/stdio.js"),
    import("@modelcontextprotocol/sdk/client/streamableHttp.js"),
    import("@modelcontextprotocol/sdk/types.js"),
    import("@modelcontextprotocol/sdk/validation/ajv"),
  ]);
  let ajv: InstanceType<typeof a.AjvJsonSchemaValidator> | undefined;
  const closedCode: number = t.ErrorCode.ConnectionClosed;
  const validator: jsonSchemaValidator = {
    getValidator: (schema) => (ajv ??= new a.AjvJsonSchemaValidator()).getValidator(schema),
  };
  return {
    Client: c.Client,
    StdioClientTransport: s.StdioClientTransport,
    StreamableHTTPClientTransport: h.StreamableHTTPClientTransport,
    CallToolResultSchema: t.CallToolResultSchema,
    McpError: t.McpError,
    closedCode,
    validator,
    transportErrors: new Set<number>([closedCode, t.ErrorCode.RequestTimeout]),
  };
}

export async function followMcp(
  server: Server,
  host: ExtensionHost,
  version: string,
  signal: AbortSignal,
): Promise<void> {
  const running = new Map<string, { config: string; stop: AbortController; done: Promise<void> }>();
  try {
    for await (const { servers } of server.watch("mcp.watch", {}, { signal })) {
      const wanted = new Map(servers.filter((s) => s.disabled !== true).map((s) => [s.name, s]));
      for (const [name, started] of running) {
        const next = wanted.get(name);
        if (next === undefined || launchConfig(next) !== started.config) {
          started.stop.abort();
          running.delete(name);
          await started.done;
        }
      }
      for (const [name, kept] of wanted) {
        if (running.has(name)) continue;
        const stop = new AbortController();
        const done = serveMcp(server, host, kept, version, AbortSignal.any([signal, stop.signal]));
        running.set(name, { config: launchConfig(kept), stop, done });
      }
    }
  } finally {
    for (const started of running.values()) started.stop.abort();
    await Promise.allSettled([...running.values()].map((s) => s.done));
  }
}

function launchConfig({ command, args, env, cwd, url, headers }: Kept): string {
  const sort = (m?: Readonly<Record<string, string>>) => {
    const e = m ? Object.entries(m) : [];
    return e.length > 0 ? e.toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)) : undefined;
  };
  return JSON.stringify({
    command,
    args: args?.length ? args : undefined,
    env: sort(env),
    cwd,
    url,
    headers: sort(headers),
  });
}

async function serveMcp(
  server: Server,
  host: ExtensionHost,
  kept: Kept,
  version: string,
  signal: AbortSignal,
): Promise<void> {
  const report = (state: "starting" | "failed", error?: string) =>
    server.call("mcp.report", { name: kept.name, state, error }, { signal }).catch(() => undefined);
  await report("starting");
  const sdk = await (sdkPromise ??= loadSdk());
  const closed = Promise.withResolvers<string>();
  let lastError = "";
  const setErr = (r: string) => {
    lastError = r;
  };
  const { transport, stderr } =
    kept.url !== undefined
      ? { transport: httpTransport(sdk, kept.url, kept.headers, setErr), stderr: () => "" }
      : stdioTransport(sdk, kept, setErr);
  const fmt = (m: string) => {
    const out = stderr();
    return out && !m.includes(out) ? `${m}: ${out}` : m;
  };
  const client = new sdk.Client({ name: "nyte", version }, { jsonSchemaValidator: sdk.validator });
  Object.assign(client, {
    onerror: (e) => {
      if (!e.message.includes("Failed to open SSE stream")) lastError = e.message;
    },
    onclose: () => closed.resolve(fmt(lastError || "Connection closed")),
  } satisfies Pick<Client, "onerror" | "onclose">);
  let remove: (() => void) | undefined;
  try {
    await client.connect(transport, { signal });
    const byName = new Map<string, string>();
    const tools: ExtensionsTool[] = [];
    let cursor: string | undefined;
    do {
      const page = await client.listTools(cursor ? { cursor } : undefined, { signal });
      for (const t of page.tools) {
        const name =
          `mcp_${kept.name}_${t.name.toLowerCase().replaceAll(/[^a-z0-9_]/g, "_")}`.slice(0, 64);
        if (byName.has(name)) continue;
        byName.set(name, t.name);
        tools.push({
          name,
          title: t.annotations?.title ?? t.title ?? t.name,
          kind: t.annotations?.readOnlyHint === true ? "read" : "other",
          description: t.description ?? t.name,
          input: { ...t.inputSchema },
        });
      }
      cursor = page.nextCursor;
    } while (cursor);
    remove = host.add({
      manifest: {
        name: `mcp_${kept.name}`,
        title: kept.name,
        description: `The tools of the MCP server ${kept.name}.`,
        tools,
      },
      async tool(call, answering) {
        const original = byName.get(call.tool);
        if (original === undefined) throw new Error(`${kept.name} has no tool ${call.tool}.`);
        try {
          const res = await client.request(
            { method: "tools/call", params: { name: original, arguments: call.input } },
            sdk.CallToolResultSchema,
            { signal: answering.signal },
          );
          return { output: spoken(res.content), outcome: res.isError === true ? "error" : "ok" };
        } catch (error) {
          if (answering.signal.aborted) throw error;
          if (error instanceof sdk.McpError && !sdk.transportErrors.has(error.code)) {
            return { output: error.message, outcome: "error" };
          }
          const detail =
            error instanceof sdk.McpError && error.code === sdk.closedCode && lastError
              ? lastError
              : errorText(error);
          return { output: fmt(detail), outcome: "unknown" };
        }
      },
    });
    if (!signal.aborted) {
      const why = await Promise.race([
        closed.promise,
        new Promise<string>((r) => signal.addEventListener("abort", () => r(""), { once: true })),
      ]);
      if (!signal.aborted) await report("failed", why);
    }
  } catch (error) {
    if (!signal.aborted) await report("failed", fmt(lastError || errorText(error)));
  } finally {
    remove?.();
    await transport.close().catch(() => undefined);
  }
}

function stdioTransport(
  sdk: Sdk,
  kept: Kept,
  onFatal: (reason: string) => void,
): { transport: Transport; stderr: () => string } {
  cachedEnv ??= Object.fromEntries(
    Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined),
  );
  const stdio = new sdk.StdioClientTransport({
    command: kept.command ?? "",
    args: kept.args,
    env: kept.env === undefined ? cachedEnv : { ...cachedEnv, ...kept.env },
    cwd: kept.cwd,
    stderr: "pipe",
  });
  let stderr = "";
  let broken: Error | undefined;
  let closing: Promise<void> | undefined;
  const waiters = new Set<(error: Error) => void>();
  const failWaiters = (error: Error) => {
    for (const reject of waiters) reject(error);
    waiters.clear();
  };
  const origSend = stdio.send.bind(stdio);
  const origClose = stdio.close.bind(stdio);
  stdio.stderr?.on("data", (chunk: unknown) => {
    stderr = (stderr + String(chunk)).slice(-2000);
  });
  Object.assign(stdio, {
    onclose: () => failWaiters(broken ?? new Error("Connection closed")),
    onerror: (error) => {
      if (
        broken ||
        !("code" in error && typeof error.code === "string" && BROKEN_PIPE.test(error.code))
      ) {
        return;
      }
      broken = error;
      onFatal(error.message);
      failWaiters(error);
      const fire = stdio.onclose;
      Object.assign(stdio, { onclose: undefined });
      fire?.();
      void stdio.close();
    },
  } satisfies Pick<Transport, "onclose" | "onerror">);
  stdio.send = (msg) =>
    broken
      ? Promise.reject(broken)
      : new Promise<void>((resolve, reject) => {
          waiters.add(reject);
          void origSend(msg)
            .then(resolve, reject)
            .finally(() => waiters.delete(reject));
        });
  stdio.close = () =>
    (closing ??= (async () => {
      failWaiters(broken ?? new Error("Connection closed"));
      const pid = stdio.pid;
      const before = pid ? await descendants(pid) : [];
      if (broken && pid) killPid(pid, "SIGTERM");
      const done = origClose().catch(() => undefined);
      if (pid) {
        const grace = new AbortController();
        await Promise.race([
          done,
          delay(150, undefined, { signal: grace.signal }).catch(() => undefined),
        ]);
        grace.abort();
        await killTree(pid, before);
      }
      await done;
    })());
  return { transport: stdio, stderr: () => stderr.trim() };
}

function killPid(pid: number, sig: NodeJS.Signals | 0): boolean {
  try {
    process.kill(pid, sig);
    return true;
  } catch {
    return false;
  }
}

async function descendants(root: number): Promise<number[]> {
  if (process.platform === "win32") return [];
  const { stdout } = await execFileAsync("ps", ["-ax", "-o", "pid=,ppid="]).catch(() => ({
    stdout: "",
  }));
  const pairs = stdout
    .trim()
    .split("\n")
    .map((l) => l.trim().split(/\s+/u).map(Number));
  const seen = new Set([root]);
  for (const parent of seen) {
    for (const [pid, ppid] of pairs) {
      if (ppid === parent && pid && pid > 1 && pid !== process.pid) seen.add(pid);
    }
  }
  seen.delete(root);
  return [...seen];
}

async function killTree(root: number, before: readonly number[]): Promise<void> {
  const pids = [
    ...new Set([...before, ...(killPid(root, 0) ? await descendants(root) : []), root]),
  ];
  const live = () => pids.filter((p) => p > 1 && p !== process.pid && killPid(p, 0));
  for (const sig of ["SIGTERM", "SIGKILL"] as const) {
    const targets = live();
    if (targets.length === 0) return;
    for (const pid of targets) killPid(pid, sig);
    for (const end = Date.now() + 500; live().length > 0 && Date.now() < end;) await delay(25);
  }
}

async function* tapSse(
  body: ReadableStream<Uint8Array>,
  onEnd: (reason: string) => void,
): AsyncGenerator<Uint8Array> {
  const dec = new TextDecoder();
  let buf = "";
  let seenId = false;
  try {
    for await (const chunk of body) {
      if (!seenId) {
        buf = buf.slice(-64) + dec.decode(chunk, { stream: true });
        seenId = /(?:^|\r|\n)id:\s*\S/u.test(buf);
      }
      yield chunk;
    }
    if (!seenId) onEnd("SSE stream ended without a response");
  } catch (error) {
    if (!seenId) onEnd(`SSE stream disconnected: ${errorText(error)}`);
    throw error;
  }
}

function httpTransport(
  sdk: Sdk,
  url: string,
  headers: Readonly<Record<string, string>> | undefined,
  onDrop: (reason: string) => void,
): Transport {
  const pending = new Set<string | number>();
  const transport = new sdk.StreamableHTTPClientTransport(new URL(url), {
    requestInit: headers && { headers: { ...headers } },
    fetch: async (input, init) => {
      const id = init?.method === "POST" ? postId.getStore() : undefined;
      const res = await fetch(input, init);
      if (
        id === undefined ||
        !res.ok ||
        !res.body ||
        !res.headers.get("content-type")?.toLowerCase().includes("text/event-stream")
      ) {
        return res;
      }
      pending.add(id);
      return new Response(
        ReadableStream.from(
          tapSse(res.body, (reason) => {
            setImmediate(() => {
              if (pending.delete(id)) {
                onDrop(reason);
                void transport.close();
              }
            });
          }),
        ),
        res,
      );
    },
  });
  const origSend = transport.send.bind(transport);
  transport.send = (msg: JSONRPCMessage, opts) => {
    const id = "method" in msg && "id" in msg ? msg.id : undefined;
    if (pending.size > 0 && "method" in msg && msg.method === "notifications/cancelled") {
      const rid = msg.params?.["requestId"];
      if (typeof rid === "number" || typeof rid === "string") pending.delete(rid);
    }
    return postId.run(id, () => origSend(msg, opts));
  };
  Object.assign(transport, {
    onmessage: (msg) => {
      if (
        pending.size > 0 &&
        "id" in msg &&
        msg.id !== undefined &&
        ("result" in msg || "error" in msg)
      ) {
        pending.delete(msg.id);
      }
    },
  } satisfies Pick<Transport, "onmessage">);
  return transport;
}

function spoken(content: ContentBlock[]): string {
  if (content.length === 1 && content[0]?.type === "text") return content[0].text;
  return content
    .map((b) => {
      if (b.type === "text") return b.text;
      if (b.type === "resource") return "text" in b.resource ? b.resource.text : b.resource.uri;
      return `[${b.type}${b.mimeType === undefined ? "" : ` ${b.mimeType}`}]`;
    })
    .join("\n");
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
