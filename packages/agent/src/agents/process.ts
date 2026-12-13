import { spawn } from "node:child_process";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";

const STDERR_KEPT = 4000;

const KILL_GRACE_MS = 2000;

export interface AgentCommand {
  readonly command: string;
  readonly args: readonly string[];
  readonly cwd: string;
  /** The whole environment of the process. */
  readonly env: NodeJS.ProcessEnv;
}

/** A child process that speaks JSON, one record a line, on its stdin and stdout. */
export interface AgentProcess {
  readonly pid: number | undefined;
  /** Each record the process wrote, in order. Ends when its stdout does. */
  readonly records: AsyncIterable<unknown>;
  /** Resolves once the process has gone, with what it last wrote to stderr. */
  readonly exited: Promise<AgentExit>;
  readonly gone: boolean;
  /** Writes one record. Rejects once the process has gone. */
  write(record: unknown): Promise<void>;
  /** Closes stdin, which asks an agent to leave in order. */
  end(): void;
  /** Ends the process and everything in its group: SIGTERM, then SIGKILL after two seconds. */
  kill(): Promise<void>;
}

export interface AgentExit {
  readonly code: number | null;
  readonly signal: NodeJS.Signals | null;
  /** The end of what the process wrote to stderr. */
  readonly stderr: string;
}

/**
 * Starts an agent in a process group of its own, so that ending it ends what it started too.
 * Rejects when the command can't be started. Records split on LF only: U+2028 and U+2029 are
 * valid inside a JSON string, and a line reader that splits on them cuts a record in two.
 */
export async function startAgent(command: AgentCommand): Promise<AgentProcess> {
  const child: ChildProcessWithoutNullStreams = spawn(command.command, [...command.args], {
    cwd: command.cwd,
    env: command.env,
    stdio: ["pipe", "pipe", "pipe"],
    detached: true,
  });

  await new Promise<void>((started, failed) => {
    child.once("spawn", started);
    child.once("error", failed);
  });

  let stderr = "";
  let gone = false;

  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (text: string) => {
    stderr = (stderr + text).slice(-STDERR_KEPT);
  });
  child.stdin.on("error", () => undefined);

  const exited = new Promise<AgentExit>((resolve) => {
    child.once("close", (code, signal) => {
      gone = true;
      resolve({ code, signal, stderr: stderr.trim() });
    });
  });

  const signalGroup = (signal: NodeJS.Signals): void => {
    if (child.pid === undefined) return;

    try {
      process.kill(-child.pid, signal);
    } catch {
      child.kill(signal);
    }
  };

  async function* records(): AsyncGenerator {
    let rest = "";

    child.stdout.setEncoding("utf8");

    for await (const text of child.stdout) {
      rest += text;

      for (let end = rest.indexOf("\n"); end >= 0; end = rest.indexOf("\n")) {
        const line = rest.slice(0, end).replace(/\r$/u, "");

        rest = rest.slice(end + 1);
        if (line.trim() === "") continue;

        try {
          yield JSON.parse(line);
        } catch {}
      }
    }
  }

  return {
    pid: child.pid,
    records: records(),
    exited,

    get gone() {
      return gone;
    },

    write(record) {
      if (gone || child.stdin.destroyed) {
        return Promise.reject(new Error("The agent's process has gone."));
      }

      return new Promise<void>((written, failed) => {
        child.stdin.write(`${JSON.stringify(record)}\n`, (error) => {
          if (error === null || error === undefined) written();
          else failed(error);
        });
      });
    },

    end() {
      child.stdin.end();
    },

    async kill() {
      if (gone) return;
      signalGroup("SIGTERM");
      const stopping = new AbortController();

      await Promise.race([
        exited,
        sleep(KILL_GRACE_MS, undefined, { signal: stopping.signal }).then(
          () => signalGroup("SIGKILL"),
          () => undefined,
        ),
      ]);
      await exited;
      stopping.abort();
    },
  };
}

/** How an agent's process ended and what it last said, for the error a turn or a launch fails with. */
export function exitReason(name: string, exit: AgentExit): string {
  const how =
    exit.signal === null ? `exited with code ${exit.code}` : `was ended by ${exit.signal}`;
  const said =
    exit.stderr === "" ? "" : ` It said: ${exit.stderr.split("\n").slice(-6).join("\n")}`;

  return `${name} ${how} before it was done.${said}`;
}
