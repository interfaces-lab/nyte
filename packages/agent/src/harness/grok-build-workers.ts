import path from "node:path";
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { agentEnv } from "../agents/find.ts";
import { RpcError, spawnRpcProcess } from "../agents/rpc-process.ts";
import type { RpcCallOptions, RpcProcess } from "../agents/rpc-process.ts";
import { num, record } from "../read.ts";
import type { Json } from "../read.ts";

declare const NYTE_GROK_BUILD_WORKER_BESIDE: boolean | undefined;

/** The model and parameter values sent to a Grok Build run. */
export interface GrokModelSelection {
  readonly id: string;
  readonly params?: readonly { readonly id: string; readonly value: string }[];
  readonly maxMode?: boolean;
}

/** A user prompt sent to a Grok Build run, with any attached images. */
export type GrokMessage =
  | string
  | {
      readonly text: string;
      readonly images: readonly { readonly data: string; readonly mimeType: string }[];
    };

/** What the run did with a steered message: took it, left it for a follow-up, or queued a run of its own for it. */
export type GrokSteerOutcome = "complete_delivered" | "revert_to_followup" | "queued";

/** What the engine asks the Grok Build worker, by JSON-RPC method, and what each answers. */
export interface GrokWorkerCalls {
  readonly open: {
    readonly params: {
      readonly cwd: string;
      readonly apiKey: string;
      readonly name: string;
      readonly model: GrokModelSelection;
      readonly settingSources: readonly ("project" | "user" | "team" | "mdm" | "plugins")[];
      readonly resume?: string;
    };
    readonly result: { readonly session: number; readonly agentId: string };
  };
  readonly send: {
    readonly params: {
      readonly session: number;
      readonly message: GrokMessage;
      readonly model: GrokModelSelection;
      readonly mcpServers?: Readonly<
        Record<
          string,
          {
            readonly type: "http";
            readonly url: string;
            readonly headers: Readonly<Record<string, string>>;
          }
        >
      >;
    };
    readonly result: unknown;
  };
  readonly summarize: { readonly params: { readonly session: number }; readonly result: unknown };
  readonly steer: {
    readonly params: { readonly session: number; readonly text: string };
    readonly result: GrokSteerOutcome;
  };
  readonly cancel: { readonly params: { readonly session: number }; readonly result: null };
  readonly close: { readonly params: { readonly session: number }; readonly result: null };
  readonly login: {
    readonly params: {
      readonly login: number;
      readonly authFile: string;
      readonly apiKeyName: string;
    };
    readonly result: { readonly email: string | null };
  };
  readonly cancel_login: { readonly params: { readonly login: number }; readonly result: null };
  readonly logout: { readonly params: { readonly authFile: string }; readonly result: null };
}

/** A JSON-RPC method name handled by the Grok Build worker. */
export type GrokWorkerMethod = keyof GrokWorkerCalls;

/** One lease of the process that runs `@cursor/sdk` for Grok Build. */
export interface GrokWorker {
  call<Method extends GrokWorkerMethod>(
    method: Method,
    params: GrokWorkerCalls[Method]["params"],
    options?: RpcCallOptions,
  ): Promise<GrokWorkerCalls[Method]["result"]>;
  /** Hears what the worker tells of one session or sign-in, until the function it answers is called. */
  listen(kind: "session" | "login", id: number, heard: (params: Json) => void): () => void;
  readonly hasExited: boolean;
  /** Gives the lease back; the process ends with its last lease. */
  release(): Promise<void>;
}

interface Shared {
  readonly sdkFolder: string;
  readonly spawned: Promise<Spawned>;
  users: number;
}

interface Spawned {
  readonly rpc: RpcProcess;
  readonly listeners: Map<string, (params: Json) => void>;
}

const EXIT_GRACE_MS = 3000;

/**
 * Starts the worker on demand and shares it: each process carries the SDK's whole runtime, so the
 * sessions and sign-ins that use one copy of the SDK use one process. A newer copy gets a process
 * of its own, and the old one ends with its last lease.
 */
export function grokWorkers(stateFolder: string) {
  let shared: Shared | undefined;

  const end = async (entry: Shared, { rpc }: Spawned): Promise<void> => {
    entry.users -= 1;
    if (entry.users > 0) return;
    if (shared === entry) shared = undefined;
    rpc.closeStdin();
    await Promise.race([rpc.exited, sleep(EXIT_GRACE_MS, undefined, { ref: false })]);
    await rpc.kill();
  };

  const lease = (entry: Shared, spawned: Spawned): GrokWorker => {
    const { rpc, listeners } = spawned;
    let released: Promise<void> | undefined;

    return {
      call: <Method extends GrokWorkerMethod>(
        method: Method,
        params: GrokWorkerCalls[Method]["params"],
        options?: RpcCallOptions,
      ) =>
        // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unnecessary-type-assertion -- our own worker answers the GrokWorkerCalls shape for each method.
        rpc.request(method, params, options) as Promise<GrokWorkerCalls[Method]["result"]>,
      listen(kind, id, heard) {
        const key = `${kind}:${id}`;

        listeners.set(key, heard);

        return () => {
          if (listeners.get(key) === heard) listeners.delete(key);
        };
      },
      get hasExited() {
        return rpc.hasExited;
      },
      release: () => (released ??= end(entry, spawned)),
    };
  };

  return {
    async acquire(sdkFolder: string, env: NodeJS.ProcessEnv): Promise<GrokWorker> {
      const reused = shared?.sdkFolder === sdkFolder ? shared : undefined;

      if (reused !== undefined) {
        reused.users += 1;
        const spawned = await reused.spawned.catch(() => undefined);

        if (spawned !== undefined && !spawned.rpc.hasExited) return lease(reused, spawned);
        reused.users -= 1;
        if (shared === reused) shared = undefined;
      }
      const entry: Shared = {
        sdkFolder,
        spawned: spawnWorker(sdkFolder, stateFolder, env),
        users: 1,
      };

      shared = entry;
      try {
        return lease(entry, await entry.spawned);
      } catch (error) {
        if (shared === entry) shared = undefined;
        throw error;
      }
    },
  };
}

const WORKER_SCRIPT =
  typeof NYTE_GROK_BUILD_WORKER_BESIDE === "boolean"
    ? path.join(__dirname, "grok-build-worker.cjs")
    : fileURLToPath(new URL("grok-build-worker.ts", import.meta.url));
const NAME = "Grok Build";

async function spawnWorker(
  sdkFolder: string,
  stateFolder: string,
  env: NodeJS.ProcessEnv,
): Promise<Spawned> {
  const listeners = new Map<string, (params: Json) => void>();
  const rpc = await spawnRpcProcess(
    {
      name: NAME,
      command: process.execPath,
      args: [WORKER_SCRIPT, sdkFolder, stateFolder],
      cwd: sdkFolder,
      env: agentEnv(env, { ELECTRON_RUN_AS_NODE: "1" }),
    },
    {
      includeJsonRpcVersion: false,
      onNotification(method, params) {
        const told = record(params);
        const kind = method === "update" ? "session" : "login";
        const id = num(told?.[kind]);

        if (told !== undefined && id !== undefined) listeners.get(`${kind}:${id}`)?.(told);
      },
      onRequest: (method) =>
        Promise.reject(new RpcError(method, -32_601, "Nyte answers no requests.")),
    },
  );

  return { rpc, listeners };
}
