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

export interface AgentProcess {
  readonly messages: AsyncIterable<unknown>;
  readonly exited: Promise<AgentExit>;
  readonly hasExited: boolean;
  write(message: unknown): Promise<void>;
  closeStdin(): void;
  kill(): Promise<void>;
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

export interface RpcOptions {
  readonly name?: string;
  readonly includeJsonRpcVersion: boolean;
  onNotification(method: string, params: unknown): void;
  onRequest(method: string, params: unknown): Promise<unknown>;
}

export interface Rpc {
  request(method: string, params: unknown, options?: RpcCallOptions): Promise<unknown>;
  notify(method: string, params: unknown): Promise<void>;
  readonly closed: Promise<void>;
}

export interface RpcProcess extends Rpc {
  readonly exited: Promise<AgentExit>;
  readonly hasExited: boolean;
  closeStdin(): void;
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

/** Records split on LF only: U+2028 and U+2029 are valid inside JSON strings. */
export async function startAgent(command: AgentCommand): Promise<AgentProcess> {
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

  async function* readMessages(): AsyncGenerator {
    let buffer = "";

    child.stdout.setEncoding("utf8");

    for await (const chunk of child.stdout) {
      buffer += chunk;

      for (let end = buffer.indexOf("\n"); end >= 0; end = buffer.indexOf("\n")) {
        const line = buffer.slice(0, end).replace(/\r$/u, "");

        buffer = buffer.slice(end + 1);
        if (line.trim() === "") continue;

        try {
          yield JSON.parse(line);
        } catch {}
      }
    }
  }

  return {
    messages: readMessages(),
    exited,

    get hasExited() {
      return hasExited;
    },

    async write(message) {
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

export function connectRpc(agentProcess: AgentProcess, options: RpcOptions): Rpc {
  const name = options.name ?? "Agent";
  const pendingRequests = new Map<number, PendingRequest>();
  const envelope = options.includeJsonRpcVersion ? { jsonrpc: "2.0" } : {};
  let nextRequestId = 0;

  const handleIncomingRequest = async (
    id: unknown,
    method: string,
    params: unknown,
  ): Promise<void> => {
    try {
      const result = await options.onRequest(method, params);

      await agentProcess.write({ ...envelope, id, result: result ?? null });
    } catch (error) {
      const code = error instanceof RpcError ? error.code : -32_603;

      await agentProcess
        .write({ ...envelope, id, error: { code, message: errorMessage(error) } })
        .catch(() => undefined);
    }
  };

  const closed = (async () => {
    for await (const raw of agentProcess.messages) {
      const message = record(raw);

      if (message === undefined) continue;
      const { id, method } = message;

      if (typeof method === "string") {
        if (id === undefined || id === null) options.onNotification(method, message["params"]);
        else void handleIncomingRequest(id, method, message["params"]);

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

    const exit = await agentProcess.exited;

    for (const pending of pendingRequests.values()) {
      pending.reject(new Error(exitReason(name, exit)));
    }
    pendingRequests.clear();
  })();

  return {
    closed,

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
        await agentProcess.write({ ...envelope, id, method, params });

        return await deferred.promise;
      } finally {
        pendingRequests.delete(id);
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
      }
    },

    notify(method, params) {
      return agentProcess.write({ ...envelope, method, params });
    },
  };
}

export async function spawnRpcProcess(
  command: AgentCommand,
  options: RpcOptions,
): Promise<RpcProcess> {
  const agentProcess = await startAgent(command);
  const rpc = connectRpc(agentProcess, {
    ...options,
    name: options.name ?? command.name ?? path.basename(command.command),
  });

  return {
    request: (method, params, callOptions) => rpc.request(method, params, callOptions),
    notify: (method, params) => rpc.notify(method, params),
    closed: rpc.closed,
    exited: agentProcess.exited,
    get hasExited() {
      return agentProcess.hasExited;
    },
    closeStdin: () => agentProcess.closeStdin(),
    kill: () => agentProcess.kill(),
  };
}

export function exitReason(name: string, exit: AgentExit): string {
  const exitSummary =
    exit.signal === null ? `exited with code ${exit.code}` : `was ended by ${exit.signal}`;
  const stderrTail =
    exit.stderr === "" ? "" : ` It said: ${exit.stderr.split("\n").slice(-6).join("\n")}`;

  return `${name} ${exitSummary} before it was done.${stderrTail}`;
}
