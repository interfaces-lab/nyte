import process from "node:process";
import { setTimeout } from "node:timers/promises";
import {
  createMcpToolName,
  JSON_RPC_ERROR_CODES,
  McpAuthRequiredError,
  McpClient,
  McpConnectionClosedError,
  McpError,
  mcpNamespace,
  mcpServerSummary,
  normalizeMcpInputSchema,
  StdioTransport,
  StreamableHttpTransport,
  toLlmContent,
} from "@earendil-works/pi-mcp";
import {
  createMcpAuthProvider,
  McpOAuthAuthorizationRequiredError,
} from "@earendil-works/pi-mcp/oauth";
import type { OAuthChallenge } from "@earendil-works/pi-mcp/oauth";
import type {
  Events,
  ExtensionHost,
  ExtensionsTool,
  Server,
  ServiceHandlers,
} from "@nyte-ai/sdk/server";
import type { Namespaces } from "./codemode.ts";
import { answerImages } from "./images.ts";
import { CLIENT, oauthStore, signIn } from "./mcp-oauth.ts";

const RETRY_FROM_MS = 1000;

const RETRY_WITHIN_MS = 60_000;

type Ended = "restart" | "failed" | "needs_sign_in";

type Kept = Events<"mcp.watch">["servers"][number];

export interface McpControl {
  readonly service: ServiceHandlers<"mcp">;
  kept: ReadonlyMap<string, Kept>;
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
        const previous = signingIn.get(name);

        previous?.stop.abort();
        await previous?.done.catch(() => undefined);

        const stop = new AbortController();
        const going = AbortSignal.any([signal, stop.signal]);
        const done = signIn({
          serverUrl: url,
          store: oauthStore(server, name, url),
          challenge: control.challenges.get(name),
          signal: going,
          emit,
          pasted: (prompt) => awaitAnswer(id, AbortSignal.any([going, prompt])),
        });

        signingIn.set(name, { stop, done });

        try {
          await done;
        } finally {
          if (signingIn.get(name)?.done === done) signingIn.delete(name);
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

interface Listed {
  readonly summary: string;
  readonly instructions?: string;
}

export async function followMcp(
  server: Server,
  host: ExtensionHost,
  version: string,
  signal: AbortSignal,
  namespaces: Namespaces = new Map(),
  control: McpControl = mcpControl(),
): Promise<void> {
  const summaries = new Map<string, string>();
  let wanted = new Map<string, Kept>();
  let listing = "";
  let unlist: (() => void) | undefined;
  // WARNING: List the servers set up, not those connected now: a line that comes and goes with a connection changes every prompt's cached start.
  const relist = (): void => {
    const servers = [...wanted.values()].toSorted((a, b) => a.name.localeCompare(b.name));
    const exposures = new Set(servers.map((kept) => kept.exposure ?? "codemode"));
    const intro = [
      "MCP servers.",
      ...(exposures.has("direct") ? ["The tools of `direct` servers are offered to you."] : []),
      ...(exposures.has("codemode")
        ? ["Call the tools of `codemode` servers from codemode scripts."]
        : []),
    ].join(" ");
    const lines = servers.map((kept) => {
      const summary = summaries.get(kept.name);

      return `- ${kept.name} (${kept.exposure ?? "codemode"})${summary === undefined ? "" : `: ${summary}`}`;
    });
    const text = servers.length === 0 ? "" : [intro, ...lines].join("\n");

    if (text === listing) return;
    listing = text;
    if (text === "") {
      unlist?.();
      unlist = undefined;

      return;
    }
    unlist = host.add({
      manifest: { name: "mcp", prompts: [{ id: "servers", order: 95, text }] },
    });
  };
  const list = (name: string, entry?: Listed): void => {
    if (entry === undefined) {
      namespaces.delete(mcpNamespace(name));

      return;
    }
    const { summary, instructions } = entry;

    namespaces.set(mcpNamespace(name), { title: name, ...(instructions && { instructions }) });
    if (summary === "") summaries.delete(name);
    else summaries.set(name, summary);
    relist();
  };
  const running = new Map<string, { config: string; stop: AbortController; done: Promise<void> }>();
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
      let pause = RETRY_FROM_MS;
      let again = false;
      while (!lifetime.aborted) {
        const attempt = new AbortController();
        const startedAt = Date.now();
        let ended: Ended = "failed";
        const stopAttempt = () => attempt.abort(lifetime.reason);
        lifetime.addEventListener("abort", stopAttempt, { once: true });
        try {
          ended = await serveMcp(
            server,
            host,
            kept,
            version,
            list,
            control,
            attempt.signal,
            again ? "again" : "first",
          );
        } finally {
          lifetime.removeEventListener("abort", stopAttempt);
          attempt.abort();
        }
        again = ended === "failed";
        if (ended === "restart") continue;
        if (ended === "needs_sign_in" || kept.url === undefined) break;
        if (Date.now() - startedAt > RETRY_WITHIN_MS) pause = RETRY_FROM_MS;
        await setTimeout(pause, undefined, { signal: lifetime }).catch(() => undefined);
        pause = Math.min(2 * pause, RETRY_WITHIN_MS);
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
        for (const name of summaries.keys()) if (!wanted.has(name)) summaries.delete(name);
        relist();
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
  list: (name: string, entry?: Listed) => void,
  control: McpControl,
  signal: AbortSignal,
  attempt: "first" | "again",
): Promise<Ended> {
  let restart = false;
  let signInNeeded = false;
  const report = (state: "starting" | "failed" | "needs_sign_in", error?: string) =>
    server.call("mcp.report", { name: kept.name, state, error }, { signal }).catch(() => undefined);
  if (attempt === "first") await report("starting");
  const { url, headers } = kept;
  const signsIn =
    url !== undefined &&
    !Object.keys(headers ?? {}).some((header) => header.toLowerCase() === "authorization");
  // WARNING: once one request's refresh was refused the tokens are gone, so the others' end in a plain 401.
  const wantsSignIn = (error: unknown): boolean =>
    error instanceof McpOAuthAuthorizationRequiredError ||
    (signsIn && error instanceof McpAuthRequiredError);
  const transport =
    url === undefined
      ? new StdioTransport({
          command: kept.command ?? "",
          args: kept.args ?? [],
          env: { ...kept.env },
          cwd: kept.cwd ?? process.cwd(),
          stderr: "pipe",
        })
      : new StreamableHttpTransport({
          url,
          headers: { ...headers },
          ...(signsIn && {
            authProvider: createMcpAuthProvider({
              ...CLIENT,
              settings: () => CLIENT.settings,
              serverUrl: url,
              store: oauthStore(server, kept.name, url),
              onChallenge: (challenge) => control.challenges.set(kept.name, challenge),
            }),
          }),
        });
  const fmt = (m: string) => {
    const out = transport instanceof StdioTransport ? transport.stderr.trim() : "";
    return out && !m.includes(out) ? `${m}: ${out}` : m;
  };
  const client = new McpClient({ name: "nyte", version });
  const closed = Promise.withResolvers<string>();
  let lastError = "";
  client.onError((e) => {
    lastError = e instanceof Error ? e.message : String(e);
  });
  client.onClose(() => closed.resolve(fmt(lastError || "Connection closed")));
  const stop = (): void => void client.close();
  signal.addEventListener("abort", stop, { once: true });
  let remove: (() => void) | undefined;
  let calls = 0;
  try {
    await client.connect(transport);
    const byName = new Map<string, string>();
    const tools: ExtensionsTool[] = [];
    for (const t of await client.listTools({ signal })) {
      const name = createMcpToolName(kept.name, t.name.toLowerCase(), (n) => byName.has(n));
      byName.set(name, t.name);
      tools.push({
        name,
        title: t.annotations?.title ?? t.title ?? t.name,
        kind: t.annotations?.readOnlyHint === true ? "read" : "other",
        description: t.description ?? t.name,
        input: normalizeMcpInputSchema(t.inputSchema),
        exposure: kept.exposure === "direct" ? "model" : "code",
      });
    }
    const instructions = client.instructions?.trim() || undefined;

    list(kept.name, {
      summary: mcpServerSummary(undefined, instructions).slice(0, 200),
      ...(instructions && { instructions }),
    });
    remove = host.add({
      manifest: {
        name: mcpNamespace(kept.name),
        title: kept.name,
        description: `The tools of the MCP server ${kept.name}.`,
        tools,
      },
      async tool(call, answering) {
        const original = byName.get(call.tool) ?? call.tool;
        calls += 1;
        try {
          const res = await client.callTool(original, call.input, { signal: answering.signal });
          const content = toLlmContent(res);
          const { images, notes } = answerImages(
            content.flatMap((b) => (b.type === "image" ? [{ data: b.data, name: original }] : [])),
          );

          return {
            output: [...content.flatMap((b) => (b.type === "text" ? [b.text] : [])), ...notes]
              .filter((line) => line !== "")
              .join("\n"),
            outcome: res.isError === true ? "error" : "ok",
            ...(images.length === 0 ? {} : { images }),
          };
        } catch (error) {
          if (wantsSignIn(error)) {
            signInNeeded = true;

            return {
              output: `${kept.name} needs the user to sign in again before its tools work.`,
              outcome: "error",
            };
          }
          if (answering.signal.aborted) {
            if (url === undefined) {
              restart = true;
              await client.close();
            }
            throw error;
          }
          if (error instanceof McpError && error.code !== JSON_RPC_ERROR_CODES.internalError) {
            return { output: error.message, outcome: "error" };
          }
          const detail =
            error instanceof McpConnectionClosedError && lastError ? lastError : errorText(error);
          return { output: fmt(detail), outcome: "unknown" };
        } finally {
          calls -= 1;
          // WARNING: closing sooner cuts off the calls still going, which then can't tell whether they took effect.
          if (signInNeeded && calls === 0) void client.close();
        }
      },
    });
    if (!signal.aborted) {
      const why = await closed.promise;
      if (!signal.aborted && !restart) {
        await (signInNeeded ? report("needs_sign_in") : report("failed", why));
      }
    }
  } catch (error) {
    signInNeeded = wantsSignIn(error);
    if (!signal.aborted) {
      await (signInNeeded
        ? report("needs_sign_in")
        : report("failed", fmt(lastError || errorText(error))));
    }
  } finally {
    signal.removeEventListener("abort", stop);
    remove?.();
    list(kept.name);
    await client.close().catch(() => undefined);
  }

  return restart ? "restart" : signInNeeded ? "needs_sign_in" : "failed";
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
