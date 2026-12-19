import { spawn } from "node:child_process";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import path from "node:path";
import { errorMessage, num, record, str } from "../read.ts";

const MAX_STDERR_CHARS = 4000;
const KILL_GRACE_MS = 2000;
const WRITE_FAILED_WAIT_MS = 1000;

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

export interface RpcCallOptions {
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
}

/** How {@link spawnRpcProcess} speaks with an agent, and what it does with the agent's messages. */
export interface RpcOptions {
  /** Whether each message carries `"jsonrpc": "2.0"`. Codex's app-server leaves it out. */
  readonly includeJsonRpcVersion: boolean;
  onNotification(method: string, params: unknown): void;
  /**
   * Answers a request from the agent. A thrown {@link RpcError} is sent with its code, and any
   * other error as an internal error.
   */
  onRequest(method: string, params: unknown): Promise<unknown>;
}

/** An agent process that speaks JSON-RPC over its stdin and stdout, one message per line. */
export interface RpcProcess {
  /**
   * Sends a request and resolves to its result. It rejects with an {@link RpcError} when the agent
   * answers with an error. It also rejects when `options` time out or abort, or when the process
   * exits first.
   */
  request(method: string, params: unknown, options?: RpcCallOptions): Promise<unknown>;
  notify(method: string, params: unknown): Promise<void>;
  /** Settles once stdout has ended and every pending request has been rejected. */
  readonly closed: Promise<void>;
  /** Settles when the process exits, with how it ended. */
  readonly exited: Promise<AgentExit>;
  readonly hasExited: boolean;
  /** Ends the agent's stdin, which asks most agents to exit. */
  closeStdin(): void;
  /** Ends the agent's process group: SIGTERM, then SIGKILL if it still runs two seconds later. */
  kill(): Promise<void>;
}

interface PendingRequest {
  readonly method: string;
  resolve(value: unknown): void;
  reject(error: unknown): void;
}

function waitForExitOrTimeout(
  exited: Promise<AgentExit>,
  timeoutMs: number,
): Promise<AgentExit | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;

  return Promise.race([
    exited,
    new Promise<undefined>((resolve) => {
      timer = setTimeout(() => resolve(undefined), timeoutMs);
    }),
  ]).finally(() => clearTimeout(timer));
}

/**
 * Starts an agent in a process group of its own and speaks JSON-RPC with it. Messages are split
 * on LF only, because U+2028 and U+2029 are valid inside JSON strings. A line that isn't a JSON
 * object is dropped. The caller ends the process with {@link RpcProcess.kill}.
 */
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

  const exited = new Promise<AgentExit>((resolve) => {
    child.once("close", (code, signal) => {
      hasExited = true;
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

    throw exit === undefined
      ? writeError
      : new Error(exitReason(name, exit), { cause: writeError });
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

  const closed = (async () => {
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

      deferred.promise.catch(() => undefined);
      const rejectPending = (reason: unknown): void => {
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
        await write({ ...envelope, id, method, params });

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
      if (hasExited) return;
      signalGroup("SIGTERM");
      const timer = setTimeout(() => signalGroup("SIGKILL"), KILL_GRACE_MS).unref();

      await exited;
      clearTimeout(timer);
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
