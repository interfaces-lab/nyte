import { execFile, spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";
import { Type } from "typebox";
import { Compile } from "typebox/compile";
import type { ChatsPart, Events, IdChat, IdRun, Server } from "@nyte-ai/sdk/server";
import { dial } from "@nyte-ai/sdk/server/node";

const execute = promisify(execFile);

const serverStatus = Compile(Type.Object({ version: Type.String() }));

const REPO = resolve(import.meta.dirname, "../../../..");
const SERVER_DIR = join(REPO, "server");

/** The workspace folder the bench's chats run in. */
export const FOLDER = join(REPO, "apps/desktop");

/**
 * Makes a new folder whose name starts with `prefix`, under `WINDOW_BENCH_SCRATCH` or
 * ~/nyte-scratch/window-bench. The caller removes it.
 *
 * A server home holds Unix sockets, whose paths are capped near 104 bytes, so keep the scratch
 * root short.
 */
export async function scratchFolder(prefix: string): Promise<string> {
  const root =
    process.env["WINDOW_BENCH_SCRATCH"] ?? join(homedir(), "nyte-scratch", "window-bench");

  await mkdir(root, { recursive: true });

  return mkdtemp(join(root, prefix));
}

/** The `nyte` the bench runs: `WINDOW_BENCH_NYTE`, or one built from this checkout into the bench's scratch folder. */
export async function nyteBinary(scratch: string): Promise<string> {
  const given = process.env["WINDOW_BENCH_NYTE"];

  if (given !== undefined && given !== "") return given;
  const out = join(scratch, "nyte");

  await execute("sh", ["scripts/build.sh", "-p", "2", "-o", out], {
    cwd: SERVER_DIR,
    env: { ...process.env, GOMAXPROCS: "4" },
    maxBuffer: 16 * 1024 * 1024,
  });

  return out;
}

/** A real Nyte server the bench runs, with a fake engine in place of the agent. */
export interface BenchServer {
  /** The server's home folder. */
  readonly home: string;
  /** A connection to the server as its owner. */
  readonly owner: Server;
  readonly engine: FakeEngine;
  /** Stops the server and deletes its home. */
  stop(): Promise<void>;
}

async function waitForSocket(path: string, child: ChildProcess): Promise<void> {
  const deadline = Date.now() + 20_000;

  while (!existsSync(path)) {
    if (child.exitCode !== null) {
      throw new Error(`nyte server exited with ${String(child.exitCode)}`);
    }
    if (Date.now() > deadline) throw new Error(`nyte server didn't open ${path}`);
    await sleep(50);
  }
}

/**
 * Runs `nyte server run --engine=false` in a home of its own from {@link scratchFolder}, and
 * plays the engine itself, so no model is called.
 */
export async function startServer(nyte: string): Promise<BenchServer> {
  const home = await scratchFolder("home-");
  const { ELECTRON_RUN_AS_NODE: _ignored, ...env } = process.env;
  const child = spawn(nyte, ["server", "run", "--home", home, "--engine=false"], {
    env: { ...env, NYTE_HOME: home },
    stdio: ["ignore", "ignore", "pipe"],
  });
  let log = "";

  child.stderr?.on("data", (chunk: Buffer) => {
    log = (log + chunk.toString()).slice(-8000);
  });
  await waitForSocket(join(home, "server", "engine.sock"), child).catch((cause: unknown) => {
    throw new Error(`${String(cause)}\n${log}`, { cause });
  });

  const { stdout } = await execute(nyte, ["server", "status", "--json", "--home", home], {
    env: { ...env, NYTE_HOME: home },
  });
  const { version } = serverStatus.Parse(JSON.parse(stdout));
  const owner = dial(join(home, "server", "nyte.sock"));
  const engine = await FakeEngine.connect(join(home, "server", "engine.sock"), owner, version);

  return {
    home,
    owner,
    engine,
    async stop() {
      engine.close();
      owner.close();
      child.kill("SIGTERM");
      await new Promise((done) => {
        if (child.exitCode !== null) done(undefined);
        else child.once("exit", done);
      });
      await rm(home, { recursive: true, force: true });
    },
  };
}

/** What the fake engine does in a run: it writes the run's output, and the run finishes when it resolves. */
export type TurnScript = (run: RunWriter) => Promise<void>;

/** Writes a run's output as the engine does. */
export interface RunWriter {
  readonly id: IdRun;
  /** Streams `text` onto the in-progress item `item`, as `runs.progress` does. */
  progress(item: string, text: string): Promise<void>;
  /** Adds a finished entry made of `parts`. */
  append(parts: readonly ChatsPart[]): Promise<void>;
  /** Records the result of tool call `call`. */
  result(call: string, text: string): Promise<void>;
}

/** The engine's half of the protocol, answering each claimed run with the script its chat was given. */
export class FakeEngine {
  private readonly server: Server;
  private readonly owner: Server;
  private readonly scripts = new Map<IdChat, TurnScript>();
  private readonly done = new Map<IdChat, PromiseWithResolvers<void>>();
  private readonly stop = new AbortController();

  private constructor(server: Server, owner: Server) {
    this.server = server;
    this.owner = owner;
  }

  /**
   * Connects to the server's engine socket, introduces itself with the server's `version`, and
   * starts claiming runs. `owner` is the owner's connection, which {@link FakeEngine.turn} sends
   * messages on.
   */
  static async connect(socket: string, owner: Server, version: string): Promise<FakeEngine> {
    const server = dial(socket);

    await server.call("engine.hello", { version });
    const engine = new FakeEngine(server, owner);

    void engine.claim();

    return engine;
  }

  private async claim(): Promise<void> {
    while (!this.stop.signal.aborted) {
      const claimed = Promise.withResolvers<Events<"runs.claim">>();
      const watching = (async () => {
        for await (const event of this.server.watch(
          "runs.claim",
          { wait: true },
          { signal: this.stop.signal },
        )) {
          claimed.resolve(event);
        }
      })().catch(() => undefined);

      const event = await Promise.race([claimed.promise, watching.then(() => undefined)]);

      if (event === undefined) return;
      void this.play(event).catch(() => undefined);
    }
  }

  private async play(event: Events<"runs.claim">): Promise<void> {
    const run = event.run.id;
    const chat = event.chat.id;
    const script = this.scripts.get(chat);

    this.scripts.delete(chat);
    const writer: RunWriter = {
      id: run,
      progress: async (item, text) => {
        await this.server.call("runs.progress", { run, item, kind: "text", text });
      },
      append: async (parts) => {
        await this.server.call("runs.append", {
          run,
          id: `entry_${crypto.randomUUID()}`,
          parts: [...parts],
        });
      },
      result: async (call, text) => {
        await this.server.call("runs.result", { run, call, text });
      },
    };

    try {
      await script?.(writer);
      await this.server.call("runs.finish", { run });
    } catch (cause) {
      await this.server.call("runs.finish", { run, error: String(cause) }).catch(() => undefined);
    }
    this.done.get(chat)?.resolve();
    this.done.delete(chat);
  }

  /** Sends `text` to `chat` as its owner and answers it with `script`. Resolves once the run is finished. */
  async turn(chat: IdChat, text: string, script: TurnScript): Promise<void> {
    const done = Promise.withResolvers<void>();

    this.scripts.set(chat, script);
    this.done.set(chat, done);
    await this.owner.call("chats.send", { chat, id: `entry_${crypto.randomUUID()}`, text });
    await done.promise;
  }

  /** A call on the engine's connection, as the engine's own tools make. */
  readonly call: Server["call"] = (method, params, options) =>
    this.server.call(method, params, options);

  /** Stops claiming runs and closes the engine's connection. */
  close(): void {
    this.stop.abort();
    this.server.close();
  }
}

/**
 * A markdown answer of five paragraphs with a code block and a list. `seed` and `index` go into
 * its text, so no two answers match.
 */
export function answerText(seed: string, index: number): string {
  return [
    `${seed}, turn ${String(index)}: the pager drops pinned rows when the window shrinks below the first page, so the fix keeps them in the measured set before it trims the rest.`,
    `The change touches \`pager.ts\` and its test, with **bold words** and a [link](https://example.com/${String(index)}) in the second paragraph.`,
    [
      "```ts",
      `export function keep${String(index)}(rows: readonly Row[], pinned: ReadonlySet<string>): Row[] {`,
      "  return rows.filter((row) => pinned.has(row.id) || row.visible);",
      "}",
      "```",
    ].join("\n"),
    "- it keeps pinned rows\n- the window measures them first\n- the test covers a shrink",
    `Last paragraph for turn ${String(index)}: run \`pnpm test\` in the package to see it pass.`,
  ].join("\n\n");
}

/** A finished turn: one tool call and its result, then a markdown answer. */
export function settledTurn(seed: string, index: number): TurnScript {
  return async (run) => {
    const call = `call_${crypto.randomUUID()}`;

    await run.append([
      { type: "tool_call", id: call, name: "read", input: { path: "src/pager.ts" } },
    ]);
    await run.result(call, "export function pager() {}\n".repeat(20));
    await run.append([{ type: "text", text: answerText(seed, index) }]);
  };
}

/** The chats {@link seed} made, oldest first. */
export interface SeededChats {
  /** Chats with one turn each. */
  readonly short: readonly IdChat[];
  /** Chats with many turns each. */
  readonly long: readonly IdChat[];
}

/** Dozens of chats with a turn each, then a few long ones, which are the newest and so lead the sidebar. */
export async function seed(
  server: BenchServer,
  counts: { readonly short: number; readonly long: number; readonly longTurns: number },
): Promise<SeededChats> {
  const short: IdChat[] = [];
  const long: IdChat[] = [];

  await server.owner.call("workspaces.add", {
    id: `workspace_${crypto.randomUUID()}`,
    path: FOLDER,
  });

  for (let index = 0; index < counts.short; index += 1) {
    const chat: IdChat = `chat_${crypto.randomUUID()}`;

    await server.owner.call("chats.create", {
      id: chat,
      folder: FOLDER,
      title: `Chat ${String(index + 1)} about the pager`,
    });
    await server.engine.turn(chat, "Why do pinned rows drop?", settledTurn("short", 0));
    short.push(chat);
  }

  for (let index = 0; index < counts.long; index += 1) {
    const chat: IdChat = `chat_${crypto.randomUUID()}`;

    await server.owner.call("chats.create", {
      id: chat,
      folder: FOLDER,
      title: `Long chat ${String(index + 1)}`,
    });
    for (let turn = 0; turn < counts.longTurns; turn += 1) {
      await server.engine.turn(
        chat,
        `Question ${String(turn)} about the pager`,
        settledTurn(`long ${String(index)}`, turn),
      );
    }
    long.push(chat);
  }

  return { short, long };
}

/** A reply {@link stream} is writing. */
export interface Streamed {
  /** Resolves with the run's ID once the engine claims it. */
  readonly run: Promise<IdRun>;
  /** When each chunk went out, and the last word in it. */
  readonly sent: { readonly at: number; readonly word: number }[];
  /** Ends the stream after the chunk in flight. */
  stop(): void;
  /** Resolves once the run has finished. */
  readonly finished: Promise<void>;
}

/**
 * Streams words into a new turn on `chat` until stopped: `wordsPerChunk` words every
 * `everyMs`, a paragraph break every eight chunks.
 */
export function stream(
  server: BenchServer,
  chat: IdChat,
  options: { readonly everyMs: number; readonly wordsPerChunk: number },
): Streamed {
  const sent: { at: number; word: number }[] = [];
  const stopped = Promise.withResolvers<void>();
  const claimed = Promise.withResolvers<IdRun>();
  let stopping = false;
  const finished = server.engine.turn(chat, "Stream a long answer", async (run) => {
    claimed.resolve(run.id);
    const item = `item_${crypto.randomUUID()}`;
    let word = 0;
    let chunk = 0;
    let text = "";

    while (!stopping) {
      const words: string[] = [];

      for (let i = 0; i < options.wordsPerChunk; i += 1) {
        word += 1;
        words.push(`w${String(word).padStart(5, "0")}`);
      }
      chunk += 1;
      const delta = `${words.join(" ")}${chunk % 8 === 0 ? "\n\n" : " "}`;

      text += delta;
      await run.progress(item, delta);
      sent.push({ at: performance.timeOrigin + performance.now(), word });
      await Promise.race([sleep(options.everyMs), stopped.promise]);
    }
    await run.append([{ type: "text", text }]);
  });

  return {
    run: claimed.promise,
    sent,
    stop() {
      stopping = true;
      stopped.resolve();
    },
    finished,
  };
}
