import { AsyncLocalStorage } from "node:async_hooks";
import { spawn } from "node:child_process";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { once } from "node:events";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import type { FetchLike, Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import type { CallToolResultSchema, JSONRPCMessage } from "@modelcontextprotocol/sdk/types.js";
import type { jsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/types.js";
import type {
  Events,
  ExtensionHost,
  ExtensionsTool,
  Server,
  ServiceHandlers,
} from "@nyte-ai/sdk/server";
import type { Namespaces } from "./codemode.ts";
import { answerImages } from "./images.ts";
import type { OAuthChallenge } from "./mcp-oauth.ts";

type Kept = Events<"mcp.watch">["servers"][number];
type ContentBlock = ReturnType<typeof CallToolResultSchema.parse>["content"][number];
type Sdk = Awaited<ReturnType<typeof loadSdk>>;

const postId = new AsyncLocalStorage<string | number | undefined>();
let sdkPromise: Promise<Sdk> | undefined;

async function loadSdk() {
  const [c, s, h, t, a, oauth] = await Promise.all([
    import("@modelcontextprotocol/sdk/client/index.js"),
    import("@modelcontextprotocol/sdk/shared/stdio.js"),
    import("@modelcontextprotocol/sdk/client/streamableHttp.js"),
    import("@modelcontextprotocol/sdk/types.js"),
    import("@modelcontextprotocol/sdk/validation/ajv"),
    import("./mcp-oauth.ts"),
  ]);
  let ajv: InstanceType<typeof a.AjvJsonSchemaValidator> | undefined;
  const closedCode: number = t.ErrorCode.ConnectionClosed;
  const validator: jsonSchemaValidator = {
    getValidator: (schema) => (ajv ??= new a.AjvJsonSchemaValidator()).getValidator(schema),
  };
  return {
    Client: c.Client,
    ReadBuffer: s.ReadBuffer,
    serializeMessage: s.serializeMessage,
    StreamableHTTPClientTransport: h.StreamableHTTPClientTransport,
    CallToolResultSchema: t.CallToolResultSchema,
    McpError: t.McpError,
    closedCode,
    validator,
    transportErrors: new Set<number>([closedCode, t.ErrorCode.RequestTimeout]),
    oauth,
  };
}

/**
 * What the server asks of the MCP servers followMcp runs: sign in to one over OAuth, take the
 * owner's answer to that sign-in, and reconnect one.
 */
export interface McpControl {
  readonly service: ServiceHandlers<"mcp">;
  /** Every server mcp.watch names, disabled or not. */
  kept: ReadonlyMap<string, Kept>;
  /** What each HTTP server's last refusal asked of a sign-in. */
  readonly challenges: Map<string, OAuthChallenge>;
  restart(name: string): Promise<void>;
}

export function mcpControl(): McpControl {
  const waiting = new Map<string, (value: string) => void>();
  const signingIn = new Map<
    string,
    { readonly stop: AbortController; readonly done: Promise<unknown> }
  >();

  const awaitAnswer = (id: string, signal: AbortSignal): Promise<string> => {
    const answered = Promise.withResolvers<string>();
    const withdrawn = (): void => answered.reject(signal.reason);

    waiting.set(id, answered.resolve);
    signal.addEventListener("abort", withdrawn, { once: true });

    return answered.promise.finally(() => {
      waiting.delete(id);
      signal.removeEventListener("abort", withdrawn);
    });
  };

  const control: McpControl = {
    kept: new Map(),
    challenges: new Map(),
    restart: async () => undefined,
    service: {
      async "mcp.login"({ id, name }, { server, signal, emit }) {
        const kept = control.kept.get(name);

        if (kept === undefined) throw new Error(`No MCP server is named ${name}.`);
        const { url } = kept;

        if (url === undefined) {
          throw new Error(`${name} runs a command, so it has nothing to sign in to.`);
        }

        if (Object.keys(kept.headers ?? {}).some((h) => h.toLowerCase() === "authorization")) {
          throw new Error(`${name} sends its own Authorization header.`);
        }
        const { oauth } = await (sdkPromise ??= loadSdk());
        const key = oauth.oauthKey(name, url);
        const previous = signingIn.get(key);

        previous?.stop.abort();
        await previous?.done.catch(() => undefined);

        const stop = new AbortController();
        const going = AbortSignal.any([signal, stop.signal]);
        const done = oauth.signIn({
          server: name,
          serverUrl: url,
          store: oauth.oauthStore(oauth.blobSecrets(server), key),
          challenge: control.challenges.get(name),
          signal: going,
          emit,
          pasted: () => awaitAnswer(id, going),
        });

        signingIn.set(key, { stop, done });

        try {
          await done;
        } finally {
          if (signingIn.get(key)?.done === done) signingIn.delete(key);
        }
        control.challenges.delete(name);
        await control.restart(name);

        return {};
      },

      async "mcp.answer"({ id, value }) {
        const answer = waiting.get(id);

        if (answer === undefined) throw new Error("The sign-in isn't waiting for an answer.");
        answer(value);

        return {};
      },

      async "mcp.reconnect"({ name }) {
        await control.restart(name);

        return {};
      },
    },
  };

  return control;
}

export async function followMcp(
  server: Server,
  host: ExtensionHost,
  version: string,
  signal: AbortSignal,
  namespaces: Namespaces = new Map(),
  control: McpControl = mcpControl(),
): Promise<void> {
  const running = new Map<string, { config: string; stop: AbortController; done: Promise<void> }>();
  let wanted = new Map<string, Kept>();
  let turn = Promise.resolve();
  const inTurn = (change: () => Promise<void>): Promise<void> => (turn = turn.then(change, change));
  const stopRunning = async (name: string): Promise<void> => {
    const started = running.get(name);
    if (started === undefined) return;
    started.stop.abort();
    running.delete(name);
    await started.done;
  };
  const start = (kept: Kept): void => {
    const stop = new AbortController();
    const lifetime = AbortSignal.any([signal, stop.signal]);
    const done = (async () => {
      while (!lifetime.aborted) {
        const attempt = new AbortController();
        const stopAttempt = () => attempt.abort(lifetime.reason);
        lifetime.addEventListener("abort", stopAttempt, { once: true });
        try {
          if (!(await serveMcp(server, host, kept, version, namespaces, control, attempt.signal))) {
            break;
          }
        } finally {
          lifetime.removeEventListener("abort", stopAttempt);
          attempt.abort();
        }
      }
    })();
    running.set(kept.name, { config: launchConfig(kept), stop, done });
  };
  control.restart = (name) =>
    inTurn(async () => {
      await stopRunning(name);
      const kept = wanted.get(name);
      if (kept !== undefined && !signal.aborted) start(kept);
    });
  try {
    for await (const { servers } of server.watch("mcp.watch", {}, { signal })) {
      control.kept = new Map(servers.map((s) => [s.name, s]));
      await inTurn(async () => {
        wanted = new Map(servers.filter((s) => s.disabled !== true).map((s) => [s.name, s]));
        for (const [name, started] of running) {
          const next = wanted.get(name);
          if (next === undefined || launchConfig(next) !== started.config) await stopRunning(name);
        }
        for (const kept of wanted.values()) if (!running.has(kept.name)) start(kept);
      });
    }
  } finally {
    for (const started of running.values()) started.stop.abort();
    await Promise.allSettled([...running.values()].map((s) => s.done));
  }
}

function launchConfig({ command, args, env, cwd, url, headers, exposure }: Kept): string {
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
    exposure,
  });
}

async function serveMcp(
  server: Server,
  host: ExtensionHost,
  kept: Kept,
  version: string,
  namespaces: Namespaces,
  control: McpControl,
  signal: AbortSignal,
): Promise<boolean> {
  let restart = false;
  let signInNeeded = false;
  const report = (state: "starting" | "failed" | "needs_sign_in", error?: string) =>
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
      ? {
          transport: httpTransport(
            sdk,
            kept.url,
            kept.headers,
            setErr,
            oauthFor(sdk, server, kept.name, kept.url, kept.headers, control),
          ),
          stderr: () => "",
        }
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
          exposure: kept.exposure === "direct" ? "model" : "code",
        });
      }
      cursor = page.nextCursor;
    } while (cursor);
    const instructions = client.getInstructions()?.trim() || undefined;
    const exposure = kept.exposure ?? "codemode";
    const first = instructions?.split("\n")[0]?.slice(0, 200);
    const about = `${String(tools.length)} ${tools.length === 1 ? "tool" : "tools"}${first ? `: ${first}` : ""}`;
    namespaces.set(`mcp_${kept.name}`, { title: kept.name, ...(instructions && { instructions }) });
    remove = host.add({
      manifest: {
        name: `mcp_${kept.name}`,
        title: kept.name,
        description: `The tools of the MCP server ${kept.name}.`,
        tools,
        prompts: [
          { id: "server", order: 95, text: `MCP server ${kept.name} (${exposure}), ${about}` },
        ],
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
          const { images, notes } = answerImages(
            res.content.flatMap((block) =>
              block.type === "image" ? [{ data: block.data, name: original }] : [],
            ),
          );

          return {
            output: [spoken(res.content), ...notes].filter((line) => line !== "").join("\n"),
            outcome: res.isError === true ? "error" : "ok",
            ...(images.length === 0 ? {} : { images }),
          };
        } catch (error) {
          if (error instanceof sdk.oauth.UnauthorizedError) {
            signInNeeded = true;
            void transport.close();

            return {
              output: `${kept.name} needs the user to sign in again before its tools work.`,
              outcome: "error",
            };
          }
          if (answering.signal.aborted) {
            if (kept.url === undefined) {
              restart = true;
              await transport.close();
            }
            throw error;
          }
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
      if (!signal.aborted && !restart) {
        await (signInNeeded ? report("needs_sign_in") : report("failed", why));
      }
    }
  } catch (error) {
    if (!signal.aborted) {
      await (error instanceof sdk.oauth.UnauthorizedError
        ? report("needs_sign_in")
        : report("failed", fmt(lastError || errorText(error))));
    }
  } finally {
    remove?.();
    namespaces.delete(`mcp_${kept.name}`);
    await transport.close().catch(() => undefined);
  }
  return restart;
}

function stdioTransport(
  sdk: Sdk,
  kept: Kept,
  onFatal: (reason: string) => void,
): { transport: Transport; stderr: () => string } {
  const buffer = new sdk.ReadBuffer();
  let child: ChildProcessWithoutNullStreams | undefined;
  let stderr = "";
  let closing: Promise<void> | undefined;
  const failed = (error: Error): void => {
    if (closing) return;
    onFatal(error.message);
    transport.onerror?.(error);
    void transport.close();
  };
  const transport: Transport = {
    async start() {
      const proc = spawn(kept.command ?? "", kept.args ?? [], {
        env: { ...process.env, ...kept.env },
        cwd: kept.cwd,
        detached: process.platform !== "win32",
        windowsHide: true,
      });
      child = proc;
      proc.on("error", failed);
      proc.once("exit", () => void transport.close());
      proc.stderr.on("data", (chunk: Buffer) => {
        stderr = (stderr + chunk.toString()).slice(-2000);
      });
      proc.stdin.on("error", failed);
      proc.stdout.on("error", failed);
      proc.stdout.on("data", (chunk: Buffer) => {
        try {
          buffer.append(chunk);
        } catch (error) {
          failed(new Error(errorText(error)));
          return;
        }
        for (;;) {
          try {
            const message = buffer.readMessage();
            if (message === null) break;
            transport.onmessage?.(message);
          } catch (error) {
            transport.onerror?.(new Error(errorText(error)));
          }
        }
      });
      await once(proc, "spawn");
    },
    send(message) {
      const stdin = child?.stdin;
      if (!stdin || closing) return Promise.reject(new Error("Connection closed"));
      return new Promise((resolve, reject) => {
        stdin.write(sdk.serializeMessage(message), (error) => (error ? reject(error) : resolve()));
      });
    },
    close() {
      return (closing ??= (async () => {
        const proc = child;
        try {
          if (proc?.pid) {
            proc.stdin.end();
            if (process.platform === "win32") {
              if (proc.exitCode === null && proc.signalCode === null) {
                const exited = once(proc, "exit");
                proc.kill();
                await exited;
              }
            } else {
              await stopGroup(proc.pid);
            }
          }
        } finally {
          buffer.clear();
          transport.onclose?.();
        }
      })());
    },
  };
  return { transport, stderr: () => stderr.trim() };
}

async function stopGroup(pid: number): Promise<void> {
  const grace = Date.now() + 500;
  const lastTry = grace + 10_000;
  for (let signal: NodeJS.Signals | 0 = "SIGTERM"; ;) {
    try {
      process.kill(-pid, signal);
    } catch (error) {
      const code = error instanceof Error && "code" in error ? error.code : undefined;
      if (code === "ESRCH" || (code === "EPERM" && Date.now() > lastTry)) return;
      // WARNING: macOS answers EPERM while the group's last process is still exiting, so it isn't gone yet.
      if (code !== "EPERM") throw error;
    }
    await delay(20);
    signal = Date.now() < grace ? 0 : "SIGKILL";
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

function oauthFor(
  sdk: Sdk,
  server: Server,
  name: string,
  url: string,
  headers: Readonly<Record<string, string>> | undefined,
  control: McpControl,
): FetchLike {
  if (Object.keys(headers ?? {}).some((h) => h.toLowerCase() === "authorization")) return fetch;
  const key = sdk.oauth.oauthKey(name, url);

  return sdk.oauth.authorizedFetch(
    sdk.oauth.createAuthProvider({
      serverUrl: url,
      store: sdk.oauth.oauthStore(sdk.oauth.blobSecrets(server), key),
      key,
      onChallenge: (challenge) => control.challenges.set(name, challenge),
    }),
  );
}

function httpTransport(
  sdk: Sdk,
  url: string,
  headers: Readonly<Record<string, string>> | undefined,
  onDrop: (reason: string) => void,
  send: FetchLike,
): Transport {
  const pending = new Set<string | number>();
  const transport = new sdk.StreamableHTTPClientTransport(new URL(url), {
    requestInit: headers && { headers: { ...headers } },
    fetch: async (input, init) => {
      const id = init?.method === "POST" ? postId.getStore() : undefined;
      const res = await send(input, init);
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
    .filter((b) => b.type !== "image")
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
