import type { AgentProcess } from "./process.ts";
import { exitReason } from "./process.ts";

/** An error an agent answered a request with. */
export class RpcError extends Error {
  readonly code: number;
  readonly data: unknown;

  constructor(method: string, code: number, message: string, data?: unknown) {
    super(`${method}: ${message}`);
    this.name = "RpcError";
    this.code = code;
    this.data = data;
  }
}

export interface RpcCallOptions {
  readonly signal?: AbortSignal;
  /** Rejects when no answer came in this long. A turn's prompt takes none. */
  readonly timeoutMs?: number;
}

export interface RpcOptions {
  /** What errors call the agent. */
  readonly name: string;
  /**
   * Whether each message carries `"jsonrpc": "2.0"`. ACP does; Codex's app-server leaves it out
   * and takes it either way.
   */
  readonly versioned: boolean;
  /** Called with each notification, in the order they came. */
  onNotification(method: string, params: unknown): void;
  /** Answers a request the agent sent. What it rejects with goes back as the error. */
  onRequest(method: string, params: unknown): Promise<unknown>;
}

/** JSON-RPC 2.0 in both directions on an agent's stdin and stdout. */
export interface Rpc {
  request(method: string, params: unknown, options?: RpcCallOptions): Promise<unknown>;
  notify(method: string, params: unknown): Promise<void>;
  /** Resolves once the agent's stdout has ended. */
  readonly closed: Promise<void>;
}

interface Waiting {
  readonly method: string;
  resolve(value: unknown): void;
  reject(error: unknown): void;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : undefined;
}

export function connectRpc(process: AgentProcess, options: RpcOptions): Rpc {
  const waiting = new Map<number, Waiting>();
  const head = options.versioned ? { jsonrpc: "2.0" } : {};
  let next = 0;

  const answer = async (id: unknown, method: string, params: unknown): Promise<void> => {
    try {
      const result = await options.onRequest(method, params);

      await process.write({ ...head, id, result: result ?? null });
    } catch (error) {
      const code = error instanceof RpcError ? error.code : -32_603;
      const message = error instanceof Error ? error.message : String(error);

      await process.write({ ...head, id, error: { code, message } }).catch(() => undefined);
    }
  };

  const closed = (async () => {
    for await (const value of process.records) {
      const message = record(value);

      if (message === undefined) continue;
      const { id, method } = message;

      if (typeof method === "string") {
        if (id === undefined || id === null) options.onNotification(method, message["params"]);
        else void answer(id, method, message["params"]);

        continue;
      }

      const held = typeof id === "number" ? waiting.get(id) : undefined;

      if (held === undefined || typeof id !== "number") continue;
      waiting.delete(id);
      const failure = record(message["error"]);

      if (failure === undefined) {
        held.resolve(message["result"]);
      } else {
        held.reject(
          new RpcError(
            held.method,
            typeof failure["code"] === "number" ? failure["code"] : -32_603,
            typeof failure["message"] === "string" ? failure["message"] : "The request failed.",
            failure["data"],
          ),
        );
      }
    }

    const exit = await process.exited;

    for (const held of waiting.values()) held.reject(new Error(exitReason(options.name, exit)));
    waiting.clear();
  })();

  return {
    closed,

    async request(method, params, callOptions = {}) {
      const { signal, timeoutMs } = callOptions;

      signal?.throwIfAborted();
      const id = ++next;
      const answered = Promise.withResolvers<unknown>();
      const withdraw = (reason: unknown): void => {
        if (waiting.delete(id)) answered.reject(reason);
      };
      const aborted = (): void => withdraw(signal?.reason);
      const timer =
        timeoutMs === undefined
          ? undefined
          : setTimeout(
              () =>
                withdraw(
                  new Error(`${options.name} didn't answer ${method} in ${timeoutMs / 1000} s.`),
                ),
              timeoutMs,
            );

      waiting.set(id, { method, resolve: answered.resolve, reject: answered.reject });
      signal?.addEventListener("abort", aborted, { once: true });

      try {
        await process.write({ ...head, id, method, params });

        return await answered.promise;
      } catch (error) {
        waiting.delete(id);

        throw error;
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener("abort", aborted);
      }
    },

    notify(method, params) {
      return process.write({ ...head, method, params });
    },
  };
}
