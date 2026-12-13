import { execFileSync, spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { closeSync, existsSync, mkdtempSync, openSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { IdChat, IdEntry, Server } from "@nyte-ai/sdk/server";
import { dial } from "@nyte-ai/sdk/server/node";

const ROOT = resolve(import.meta.dirname, "../../..");

const READY_MS = 60_000;
const KILL_MS = 5000;

/** A Nyte server of this checkout on a home of its own, with the engine, which answers chats on `scripted/scripted`. */
export interface Stack {
  readonly home: string;
  readonly socket: string;
  /** The `nyte` the server runs, for `NYTE_EXECUTABLE`. */
  readonly nyte: string;
  /** A git repository the chats work in. */
  readonly folder: string;
  readonly log: string;
  readonly server: Server;
  stop(): Promise<void>;
}

/**
 * Builds this checkout's server, unless `NYTE_BIN` names one, and runs it with the engine on a home
 * under `/tmp`, writing both their logs to one file. It answers once the engine is connected and
 * the scripted model is the default.
 */
export async function startStack(): Promise<Stack> {
  const dir = mkdtempSync("/tmp/nyte-e2e-");
  const home = join(dir, "home");
  const socket = join(home, "server", "nyte.sock");
  const log = join(dir, "stack.log");
  const nyte = process.env["NYTE_BIN"] ?? join(dir, "nyte");

  let output: number | undefined;
  let server: Server | undefined;
  const children: ChildProcess[] = [];

  const closeOutput = (): void => {
    if (output === undefined) return;
    closeSync(output);
    output = undefined;
  };

  const stop = async (): Promise<void> => {
    closeOutput();
    server?.close();

    await Promise.all(
      children.toReversed().map(
        (child) =>
          new Promise<void>((exited) => {
            if (child.exitCode !== null || child.signalCode !== null) {
              exited();

              return;
            }

            const killer = setTimeout(() => {
              child.kill("SIGKILL");
            }, KILL_MS);

            child.once("exit", () => {
              clearTimeout(killer);
              exited();
            });
            child.kill("SIGTERM");
          }),
      ),
    );
    rmSync(dir, { recursive: true, force: true });
  };

  const env = {
    ...process.env,
    NYTE_HOME: home,
    NYTE_TEST: "1",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
  };

  try {
    if (process.env["NYTE_BIN"] === undefined) {
      execFileSync(
        "sh",
        [
          "scripts/vt.sh",
          "go",
          "build",
          "-tags",
          "ts_omit_peerapiserver",
          "-o",
          nyte,
          "./cmd/nyte",
        ],
        { cwd: join(ROOT, "server"), stdio: ["ignore", "ignore", "inherit"] },
      );
    }

    output = openSync(log, "a");

    const daemon = spawn(nyte, ["server", "run", "--home", home, "--engine=false"], {
      env,
      stdio: ["ignore", output, output],
    });

    children.push(daemon);
    server = await answering(socket, daemon, log);

    children.push(
      spawn(
        "node",
        [join(ROOT, "packages/agent/src/main.ts"), join(home, "server", "engine.sock")],
        {
          cwd: home,
          env,
          stdio: ["ignore", output, output],
        },
      ),
    );
    closeOutput();

    await engineConnected(server);
    await server.call("models.set_default", { model: { provider: "scripted", id: "scripted" } });

    const folder = join(dir, "repo");

    execFileSync("git", ["init", "-q", "-b", "main", folder], { env });
    writeFileSync(join(folder, "README.md"), "# A project for Nyte to look at\n");
    execFileSync(
      "git",
      [
        "-c",
        "user.name=Nyte",
        "-c",
        "user.email=e2e@nyte.invalid",
        "commit",
        "-q",
        "--allow-empty",
        "-m",
        "start",
      ],
      { cwd: folder, env },
    );

    return { home, socket, nyte, folder, log, server, stop };
  } catch (cause) {
    await stop();
    throw cause;
  }
}

async function answering(socket: string, daemon: ChildProcess, log: string): Promise<Server> {
  const deadline = Date.now() + READY_MS;

  for (;;) {
    if (daemon.exitCode !== null || daemon.signalCode !== null) {
      throw new Error(
        `The server exited before answering on ${socket} (code=${String(daemon.exitCode)}, signal=${String(daemon.signalCode)}; log: ${log}).`,
      );
    }

    if (existsSync(socket)) {
      const server = dial(socket);
      const answered = await server.call("server.version", {}).then(
        () => true,
        () => false,
      );

      if (answered) return server;
      server.close();
    }

    if (Date.now() > deadline) throw new Error(`The server never answered on ${socket}.`);
    await sleep(25);
  }
}

async function engineConnected(server: Server): Promise<void> {
  const stop = AbortSignal.timeout(READY_MS);

  for await (const glance of server.watch("models.watch", {}, { signal: stop })) {
    if (glance.connected) return;
  }

  throw new Error("The engine never connected to the server.");
}

/** One message of a fake transcript: what the user writes, and the lines the scripted engine acts out. */
export interface ScriptedTurn {
  readonly lines: readonly string[];
}

/** The transcript `seed` writes: thinking, a shell call, an edit, markdown, and a run that fails. */
export const FAKE_TRANSCRIPT: readonly ScriptedTurn[] = [
  {
    lines: [
      "think The folder is new to me, so I should see what is in it first.",
      "run ls -a",
      "say The folder holds a README and nothing else yet.",
    ],
  },
  {
    lines: [
      String.raw`edit NOTES.md |  | # Notes\n\n- the build passes\n- ship on Friday`,
      "say I wrote **NOTES.md** with two points, and `pnpm build` still passes.",
    ],
  },
  { lines: ["fail The scripted model gave up on purpose."] },
];

/** A question the fake transcript can end on, so the run waits for an answer. */
export const FAKE_QUESTION: ScriptedTurn = { lines: ["ask Ship it today? | Yes | No"] };

/**
 * Makes a chat in `folder` titled `title` and sends each turn, waiting for its run to end before the
 * next. A turn that asks a question ends once the run is waiting for the answer.
 */
export async function seed(
  stack: Stack,
  title: string,
  turns: readonly ScriptedTurn[],
): Promise<IdChat> {
  const chat: IdChat = `chat_${crypto.randomUUID()}`;

  await stack.server.call("chats.create", { id: chat, title, folder: stack.folder });

  for (const turn of turns) {
    const id: IdEntry = `entry_${crypto.randomUUID()}`;

    await stack.server.call("chats.send", { chat, id, text: turn.lines.join("\n") });
    await settled(stack.server, chat, id);
  }

  return chat;
}

const ENDED: ReadonlySet<string | undefined> = new Set(["completed", "failed", "stopped"]);

/** Waits until the run `entry` started has ended, or waits on the owner. */
export async function settled(server: Server, chat: IdChat, entry: IdEntry): Promise<void> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), READY_MS);
  let run: string | undefined;

  const asked = (async () => {
    for await (const { records } of server.watch("activity.watch", {}, { signal: stop.signal })) {
      if (records.some((record) => record.chat === chat && record.state === "blocked")) return true;
    }

    return false;
  })();

  const ended = (async () => {
    for await (const event of server.watch("turns.watch", { chat }, { signal: stop.signal })) {
      run ??= event.turns?.find((turn) => turn.id === entry)?.run;
      const status = event.runs?.find((candidate) => candidate.id === run)?.status;

      if (run !== undefined && ENDED.has(status)) return true;
    }

    return false;
  })();

  try {
    if (await Promise.race([asked, ended])) return;
  } finally {
    clearTimeout(timer);
    stop.abort();
    await Promise.allSettled([asked, ended]);
  }

  throw new Error(`The run for ${entry} never ended.`);
}
