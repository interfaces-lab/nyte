import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
// oxlint-disable-next-line no-restricted-imports -- @cursor/sdk is installed at run time under Nyte's home, outside any bundle, and is loaded from there on purpose.
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { createInterface } from "node:readline";
import { list, nonEmpty, num, parseJson, record, str, strings } from "../read.ts";
import { hearSubagents } from "./grok-build-sdk-edits.ts";
import type {
  GrokMessage,
  GrokSteerOutcome,
  GrokWorkerCalls,
  GrokWorkerMethod,
} from "./grok-build-workers.ts";

type SteerAck =
  // oxlint-disable-next-line nyte-code/no-sentinel-unions -- @cursor/sdk's own SteerAckOutcome, as Run.steer answers it.
  | "complete_delivered"
  | "revert_to_followup"
  | { readonly outcome: "queued"; readonly run?: CursorRun };

interface CursorRun {
  wait(): Promise<unknown>;
  cancel(): Promise<void>;
  steer?(text: string): Promise<SteerAck>;
}

interface CursorAgent {
  readonly agentId: string;
  send(message: GrokMessage, options: object): Promise<CursorRun>;
  summarize(): Promise<CursorRun>;
  close(): void;
}

interface CredentialStore {
  load(): Promise<object | undefined>;
  save(credentials: object): Promise<void>;
}

interface LocalStore {
  dispose?(): Promise<void>;
}

interface CursorSdk {
  readonly Agent: {
    create(options: object): Promise<CursorAgent>;
    resume(agentId: string, options: object): Promise<CursorAgent>;
  };
  readonly Cursor: {
    configure(options: object): void;
    readonly auth: {
      login(options: object): Promise<{ readonly email?: string }>;
      logout(options: object): Promise<void>;
    };
  };
  readonly FileCredentialStore: new (file: string) => CredentialStore;
  readonly InMemoryCredentialStore: new () => CredentialStore;
  readonly JsonlLocalAgentStore: new (root: string) => LocalStore;
}

interface CursorSqlite {
  readonly SqliteLocalAgentStore: {
    open(options: {
      readonly workspaceRef: string;
      readonly stateRoot: string;
    }): Promise<LocalStore>;
  };
}

interface Session {
  readonly agent: CursorAgent;
  readonly cwd: string;
  run: CursorRun | undefined;
  starting: AbortController | undefined;
}

interface StoreLease {
  readonly store: Promise<LocalStore>;
  users: number;
}

interface WorkerError {
  readonly name: string;
  readonly message: string;
  readonly code?: string;
  readonly status?: number;
  readonly servers?: readonly string[];
  readonly cause?: WorkerError;
}

type Handlers = {
  readonly [Method in GrokWorkerMethod]: (
    params: GrokWorkerCalls[Method]["params"],
  ) => Promise<GrokWorkerCalls[Method]["result"]>;
};

const [sdkFolder = "", stateFolder = ""] = process.argv.slice(2);

if (sdkFolder === "" || stateFolder === "") process.exit(2);

const writeFrame = process.stdout.write.bind(process.stdout);

process.stdout.write = process.stderr.write.bind(process.stderr);
console.log = console.info = console.debug = console.warn = console.error;
process.stdout.on("error", () => undefined);
process.stderr.on("error", () => undefined);
delete process.env["ELECTRON_RUN_AS_NODE"];
process.on("unhandledRejection", heedRejection);

const sessions = new Map<number, Session>();

hearSubagents(
  (update) => {
    for (const session of sessions.keys()) {
      writeJson({ method: "update", params: { session, update } });
    }
  },
  (line) => void process.stderr.write(`${line}\n`),
);

const load = createRequire(path.join(sdkFolder, "package.json"));
// oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the module Nyte installed, whose API this file names.
const sdk = load("@cursor/sdk") as CursorSdk;

if (readsHttp1(process.env)) sdk.Cursor.configure({ local: { useHttp1ForAgent: true } });

const stores = new Map<string, StoreLease>();
const logins = new Map<number, AbortController>();
let nextSession = 0;

const handlers: Handlers = {
  async open({ cwd, apiKey, name, model, settingSources, resume }) {
    const store = await leaseStore(cwd);

    try {
      const options = {
        apiKey,
        name,
        model,
        local: {
          cwd,
          store,
          settingSources,
          autoReview: false,
          sandboxOptions: { enabled: false },
          enableAgentRetries: true,
        },
      };
      const agent =
        resume === undefined
          ? await sdk.Agent.create(options)
          : await sdk.Agent.resume(resume, options);
      const session = ++nextSession;

      sessions.set(session, { agent, cwd, run: undefined, starting: undefined });

      return { session, agentId: agent.agentId };
    } catch (error) {
      await releaseStore(cwd);
      throw error;
    }
  },

  async send({ session, message, model, mcpServers }) {
    const opened = requireSession(session);
    const starting = new AbortController();
    let run: CursorRun;

    opened.starting = starting;
    try {
      run = await opened.agent.send(message, {
        model,
        signal: starting.signal,
        ...(mcpServers === undefined ? {} : { mcpServers }),
        onDelta: ({ update }: { readonly update: unknown }) =>
          writeJson({ method: "update", params: { session, update } }),
      });
    } finally {
      opened.starting = undefined;
    }

    return follow(opened, run);
  },

  async summarize({ session }) {
    const opened = requireSession(session);

    return follow(opened, await opened.agent.summarize());
  },

  async steer({ session, text }) {
    const run = requireSession(session).run;

    return readSteerAck(run?.steer === undefined ? "revert_to_followup" : await run.steer(text));
  },

  async cancel({ session }) {
    const opened = requireSession(session);

    if (opened.run === undefined) opened.starting?.abort();
    else await cancelRun(opened.run);

    return null;
  },

  async close({ session }) {
    await closeSession(session);

    return null;
  },

  async login({ login, authFile, apiKeyName }) {
    const stop = new AbortController();
    const pending = new sdk.InMemoryCredentialStore();

    logins.set(login, stop);
    try {
      const { email } = await sdk.Cursor.auth.login({
        openBrowser: false,
        store: pending,
        signal: stop.signal,
        apiKeyName,
        onLoginUrl: (url: string) => writeJson({ method: "login_url", params: { login, url } }),
      });

      stop.signal.throwIfAborted();
      const credentials = await pending.load();

      if (credentials === undefined) throw new Error("Grok Build's sign-in gave no key.");
      await new sdk.FileCredentialStore(authFile).save(credentials);

      return { email: email ?? null };
    } finally {
      logins.delete(login);
    }
  },

  async cancel_login({ login }) {
    logins.get(login)?.abort();

    return null;
  },

  async logout({ authFile }) {
    await sdk.Cursor.auth.logout({ store: new sdk.FileCredentialStore(authFile) });

    return null;
  },
};

createInterface({ input: process.stdin, crlfDelay: Infinity })
  .on("line", (line) => void answer(line))
  .on("close", () => void shutDown());

function heedRejection(reason: unknown): void {
  const leak = knownLeak(reason);

  if (leak === undefined) {
    console.error(reason);
    process.exit(1);
  }
  console.error(`${leak}; the worker goes on.`, reason);
}

const SHELL_SPAWN_MARKERS = ["dump_zsh_state", "dump_bash_state", "__CURSOR_SANDBOX_ENV_RESTORE"];
const STALL_ABORT = /^\s+at (?:\S+\.)?onStall\b/mu;

function knownLeak(reason: unknown): string | undefined {
  const told = record(reason);
  const name = str(told?.["name"]);

  if (
    str(told?.["syscall"])?.startsWith("spawn") === true &&
    str(told?.["code"]) !== undefined &&
    strings(told?.["spawnargs"]).some((arg) =>
      SHELL_SPAWN_MARKERS.some((marker) => arg.includes(marker)),
    )
  ) {
    return "Grok Build's shell didn't start";
  }
  if (!(reason instanceof Error)) return undefined;
  if (
    name === "WriteIterableClosedError" ||
    (name === "ConnectError" &&
      reason.cause instanceof Error &&
      record(reason.cause)?.["code"] === "ERR_STREAM_WRITE_AFTER_END")
  ) {
    return "Grok Build wrote to a stream it had closed";
  }
  if (name === "AbortError" && STALL_ABORT.test(reason.stack ?? "")) {
    return "Grok Build gave up on a stalled request";
  }

  return undefined;
}

function readsHttp1(env: NodeJS.ProcessEnv): boolean {
  const xdg = env["XDG_CONFIG_HOME"]?.trim();
  const folder =
    env["CURSOR_CONFIG_DIR"]?.trim() ||
    (xdg ? path.join(xdg, "cursor") : path.join(env["HOME"] ?? os.homedir(), ".cursor"));

  try {
    const config = parseJson(readFileSync(path.join(folder, "cli-config.json"), "utf8"));

    return record(config?.["network"])?.["useHttp1ForAgent"] === true;
  } catch {
    return false;
  }
}

async function answer(line: string): Promise<void> {
  const request = parseJson(line);
  const id = num(request?.["id"]);

  if (request === undefined || id === undefined) return;
  try {
    // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the engine's own requests, as grok-build-workers.ts writes them.
    const method = request["method"] as GrokWorkerMethod;
    // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the params grok-build-workers.ts writes for that method.
    const result = await handlers[method](request["params"] as never);

    writeJson({ id, result });
  } catch (error) {
    const data = describeError(error);

    writeJson({ id, error: { code: -32_000, message: data.message, data } });
  }
}

function writeJson(frame: object): void {
  writeFrame(`${JSON.stringify(frame, toWire)}\n`);
}

function toWire(_key: string, value: unknown): unknown {
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Uint8Array) {
    return Buffer.from(value.buffer, value.byteOffset, value.byteLength).toString("base64");
  }

  return value;
}

function requireSession(session: number): Session {
  const opened = sessions.get(session);

  if (opened === undefined) throw new Error("This Grok Build session is closed.");

  return opened;
}

async function follow(opened: Session, run: CursorRun): Promise<unknown> {
  opened.run = run;
  try {
    return await run.wait();
  } finally {
    if (opened.run === run) opened.run = undefined;
  }
}

async function cancelRun(run: CursorRun): Promise<void> {
  try {
    await run.cancel();
  } catch (error) {
    if (!(error instanceof Error && error.name === "AbortError")) throw error;
  }
}

function readSteerAck(ack: SteerAck): GrokSteerOutcome {
  if (typeof ack === "string") return ack;
  if (ack.run === undefined) return "queued";
  // WARNING: a run the server queued for the message goes unseen here, so it is cancelled and the engine sends the message again itself.
  void cancelRun(ack.run).catch(() => undefined);

  return "revert_to_followup";
}

async function closeSession(session: number): Promise<void> {
  const opened = sessions.get(session);

  if (opened === undefined) return;
  sessions.delete(session);
  opened.starting?.abort();
  if (opened.run !== undefined) await cancelRun(opened.run).catch(() => undefined);
  try {
    opened.agent.close();
  } finally {
    await releaseStore(opened.cwd);
  }
}

function leaseStore(cwd: string): Promise<LocalStore> {
  const held = stores.get(cwd);

  if (held !== undefined) {
    held.users += 1;

    return held.store;
  }
  const lease: StoreLease = { store: openStore(cwd), users: 1 };

  stores.set(cwd, lease);
  lease.store.catch(() => stores.delete(cwd));

  return lease.store;
}

async function openStore(cwd: string): Promise<LocalStore> {
  const root = path.join(stateFolder, createHash("sha256").update(cwd).digest("hex").slice(0, 32));
  let store: LocalStore;

  try {
    // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the module Nyte installed, whose API this file names.
    const { SqliteLocalAgentStore } = load("@cursor/sdk/sqlite") as CursorSqlite;

    store = await SqliteLocalAgentStore.open({ workspaceRef: cwd, stateRoot: root });
  } catch (error) {
    console.error(
      `Grok Build keeps its sessions in files, as its SQLite store didn't open: ${describeError(error).message}`,
    );
    store = new sdk.JsonlLocalAgentStore(path.join(root, "jsonl"));
  }

  return Object.assign(store, { persistRunEvents: false });
}

async function releaseStore(cwd: string): Promise<void> {
  const held = stores.get(cwd);

  if (held === undefined) return;
  held.users -= 1;
  if (held.users > 0) return;
  stores.delete(cwd);
  await (await held.store).dispose?.().catch(() => undefined);
}

async function shutDown(): Promise<void> {
  for (const stop of logins.values()) stop.abort();
  await Promise.allSettled([...sessions.keys()].map(closeSession));
  // WARNING: the SDK's keep-alive handles outlive its sessions, so the worker exits once its last frame is out.
  writeFrame("", () => process.exit(0));
}

const MAX_CAUSE_DEPTH = 8;

function describeError(error: unknown, depth = 0): WorkerError {
  const told = record(error);

  if (told === undefined) return { name: "Error", message: String(error) };
  const code = nonEmpty(told["code"]);
  const status = num(told["status"]);
  const cause = depth < MAX_CAUSE_DEPTH ? told["cause"] : undefined;
  const servers = list(told["servers"]).flatMap(
    (server) => nonEmpty(server) ?? nonEmpty(record(server)?.["name"]) ?? [],
  );

  return {
    name: nonEmpty(told["name"]) ?? "Error",
    message: str(told["message"]) ?? "no reason given",
    ...(code === undefined ? {} : { code }),
    ...(status === undefined ? {} : { status }),
    ...(servers.length === 0 ? {} : { servers }),
    ...(cause === undefined ? {} : { cause: describeError(cause, depth + 1) }),
  };
}
