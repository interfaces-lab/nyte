import { spawn } from "node:child_process";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { errorMessage, num, record, str } from "../read.ts";

const MAX_STDERR_CHARS = 4000;
const KILL_GRACE_MS = 1500;
const KILLED_WAIT_MS = 1000;
const GROUP_POLL_MS = 20;
const WRITE_FAILED_WAIT_MS = 1000;
const OUTPUT_AFTER_EXIT_MS = 1000;

export interface AgentCommand {
  readonly name?: string;
  readonly command: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
}

export interface AgentExit {
  readonly code: number | null;
  readonly signal: NodeJS.Signals | null;
  readonly stderr: string;
}

export class RpcError extends Error {
  readonly code: number;
  readonly reason: string;
  readonly data: unknown;

  constructor(method: string, code: number, reason: string, data?: unknown) {
    super(`${method}: ${reason}`);
    this.name = "RpcError";
    this.code = code;
    this.reason = reason;
    this.data = data;
  }
}

/** The message never reached the agent whole, so it can be sent to another process without being done twice. */
export class UndeliveredError extends Error {}

export interface RpcCallOptions {
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
}

export interface RpcOptions {
  readonly includeJsonRpcVersion: boolean;
  onNotification(method: string, params: unknown): void;
  onRequest(method: string, params: unknown): Promise<unknown>;
}

export interface RpcProcess {
  request(method: string, params: unknown, options?: RpcCallOptions): Promise<unknown>;
  notify(method: string, params: unknown): Promise<void>;
  readonly closed: Promise<void>;
  readonly exited: Promise<AgentExit>;
  /** Whether the process can no longer answer: it has exited, or closed its output on the way out. */
  readonly hasExited: boolean;
  closeStdin(): void;
  /** Ends the process and what it started in its group, in a few seconds at most. */
  kill(): Promise<void>;
}

interface PendingRequest {
  readonly method: string;
  resolve(value: unknown): void;
  reject(error: unknown): void;
}

function waitForExitOrTimeout<Exit>(
  exited: Promise<Exit>,
  timeoutMs: number,
): Promise<Exit | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;

  return Promise.race([
    exited,
    new Promise<undefined>((resolve) => {
      timer = setTimeout(() => resolve(undefined), timeoutMs);
    }),
  ]).finally(() => clearTimeout(timer));
}

/** Messages are split on LF only, because U+2028 and U+2029 are valid inside JSON strings. */
export async function spawnRpcProcess(
  command: AgentCommand,
  options: RpcOptions,
): Promise<RpcProcess> {
  const child: ChildProcessWithoutNullStreams = spawn(command.command, [...command.args], {
    cwd: command.cwd,
    env: command.env,
    stdio: ["pipe", "pipe", "pipe"],
    detached: true,
  });

  await new Promise<void>((resolve, reject) => {
    child.once("spawn", resolve);
    child.once("error", reject);
  });

  const name = command.name ?? path.basename(command.command);
  const envelope = options.includeJsonRpcVersion ? { jsonrpc: "2.0" } : {};
  const pendingRequests = new Map<number, PendingRequest>();
  let nextRequestId = 0;
  let stderr = "";
  let hasExited = false;

  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk: string) => {
    stderr = (stderr + chunk).slice(-MAX_STDERR_CHARS);
  });
  child.stdin.on("error", () => undefined);

  const outputClosed = new Promise<true>((resolve) => {
    child.once("close", () => resolve(true));
  });
  const { promise: outputLeftOpen, resolve: leaveOutput } = Promise.withResolvers<void>();
  let groupEnded = false;
  // WARNING: once the group is gone, its number can become another's, so it is never signalled again.
  const lookAtGroup = (): boolean => {
    if (groupEnded || child.pid === undefined) return true;

    try {
      process.kill(-child.pid, 0);
    } catch {
      groupEnded = true;
    }

    return groupEnded;
  };
  const waitForGroup = async (timeoutMs: number): Promise<boolean> => {
    for (const deadline = Date.now() + timeoutMs; !lookAtGroup();) {
      if (Date.now() >= deadline) return false;
      await sleep(GROUP_POLL_MS);
    }

    return true;
  };
  const exited = new Promise<AgentExit>((resolve) => {
    child.once("exit", (code, signal) => {
      hasExited = true;
      lookAtGroup();
      // WARNING: what the agent started can hold its output open long after it, so that is waited for only a moment.
      void waitForExitOrTimeout(outputClosed, OUTPUT_AFTER_EXIT_MS).then((closed) => {
        if (closed === undefined) leaveOutput();
        resolve({ code, signal, stderr: stderr.trim() });
      });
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

  const write = async (message: unknown): Promise<void> => {
    const writeError =
      hasExited || child.stdin.destroyed
        ? new Error("The agent's process has gone.")
        : await new Promise<Error | undefined>((resolve) => {
            child.stdin.write(`${JSON.stringify(message)}\n`, (error) =>
              resolve(error ?? undefined),
            );
          });

    if (writeError === undefined) return;
    const exit = await waitForExitOrTimeout(exited, WRITE_FAILED_WAIT_MS);

    throw new UndeliveredError(exit === undefined ? writeError.message : exitReason(name, exit), {
      cause: writeError,
    });
  };

  const answer = async (id: unknown, method: string, params: unknown): Promise<void> => {
    try {
      const result = await options.onRequest(method, params);

      await write({ ...envelope, id, result: result ?? null });
    } catch (error) {
      const code = error instanceof RpcError ? error.code : -32_603;

      await write({ ...envelope, id, error: { code, message: errorMessage(error) } }).catch(
        () => undefined,
      );
    }
  };

  const readOutput = async (): Promise<void> => {
    let buffer = "";

    child.stdout.setEncoding("utf8");

    for await (const chunk of child.stdout) {
      buffer += chunk;

      for (let end = buffer.indexOf("\n"); end >= 0; end = buffer.indexOf("\n")) {
        const line = buffer.slice(0, end).replace(/\r$/u, "");

        buffer = buffer.slice(end + 1);
        if (line.trim() === "") continue;
        let message: Record<string, unknown> | undefined;

        try {
          message = record(JSON.parse(line));
        } catch {}

        if (message === undefined) continue;
        const { id, method } = message;

        if (typeof method === "string") {
          if (id === undefined || id === null) options.onNotification(method, message["params"]);
          else void answer(id, method, message["params"]);

          continue;
        }

        if (typeof id !== "number") continue;
        const pending = pendingRequests.get(id);

        if (pending === undefined) continue;
        pendingRequests.delete(id);
        const errorPayload = record(message["error"]);

        if (errorPayload === undefined) {
          pending.resolve(message["result"]);
        } else {
          pending.reject(
            new RpcError(
              pending.method,
              num(errorPayload["code"]) ?? -32_603,
              str(errorPayload["message"]) ?? "The request failed.",
              errorPayload["data"],
            ),
          );
        }
      }
    }

    hasExited = true;
  };

  const closed = (async () => {
    await Promise.race([readOutput(), outputLeftOpen]);
    const exit = await exited;

    for (const pending of pendingRequests.values()) {
      pending.reject(new Error(exitReason(name, exit)));
    }
    pendingRequests.clear();
  })();

  return {
    closed,
    exited,

    get hasExited() {
      return hasExited;
    },

    async request(method, params, callOptions = {}) {
      const { signal, timeoutMs } = callOptions;

      signal?.throwIfAborted();
      const id = ++nextRequestId;
      const deferred = Promise.withResolvers<unknown>();
      const givenUp = Promise.withResolvers<never>();

      deferred.promise.catch(() => undefined);
      givenUp.promise.catch(() => undefined);
      const rejectPending = (reason: unknown): void => {
        givenUp.reject(reason);
        if (pendingRequests.delete(id)) deferred.reject(reason);
      };
      const onAbort = (): void => rejectPending(signal?.reason);
      const timer =
        timeoutMs === undefined
          ? undefined
          : setTimeout(
              () =>
                rejectPending(
                  new Error(`${name} didn't answer ${method} in ${timeoutMs / 1000} s.`),
                ),
              timeoutMs,
            );

      pendingRequests.set(id, { method, resolve: deferred.resolve, reject: deferred.reject });
      signal?.addEventListener("abort", onAbort, { once: true });

      try {
        // WARNING: a process that reads nothing leaves a long message half written for as long as it lives.
        await Promise.race([write({ ...envelope, id, method, params }), givenUp.promise]);

        return await deferred.promise;
      } finally {
        pendingRequests.delete(id);
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
      }
    },

    notify(method, params) {
      return write({ ...envelope, method, params });
    },

    closeStdin() {
      child.stdin.end();
    },

    async kill() {
      if (!lookAtGroup()) {
        signalGroup("SIGTERM");
        if (!(await waitForGroup(KILL_GRACE_MS))) {
          signalGroup("SIGKILL");
          await waitForGroup(KILLED_WAIT_MS);
        }
      }
      await waitForExitOrTimeout(exited, OUTPUT_AFTER_EXIT_MS + KILLED_WAIT_MS);
    },
  };
}

export function exitReason(name: string, exit: AgentExit): string {
  const exitSummary =
    exit.signal === null ? `exited with code ${exit.code}` : `was ended by ${exit.signal}`;
  const stderrTail =
    exit.stderr === "" ? "" : ` It said: ${exit.stderr.split("\n").slice(-6).join("\n")}`;

  return `${name} ${exitSummary} before it was done.${stderrTail}`;
}
