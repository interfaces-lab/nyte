import { setTimeout as sleep } from "node:timers/promises";
import { ServerError } from "@nyte-ai/sdk/server";
import type {
  Events,
  IdRun,
  Params,
  Server,
  Serving,
  StoreFailure,
  StoreModel,
} from "@nyte-ai/sdk/server";
import { dial } from "@nyte-ai/sdk/server/node";
import type { Link } from "./link.ts";
import { errorMessage } from "./read.ts";
import { RunFailure } from "./run-failure.ts";
import { openTurn } from "./turn.ts";
import type { OpenTurn, Turn } from "./turn.ts";

const INITIAL_RETRY_DELAY_MS = 100;
const MAX_RETRY_DELAY_MS = 5000;
const FATAL_ERROR_CODES: ReadonlySet<string> = new Set(["bad_request", "denied"]);

export interface Engine {
  readonly name: string;
  answers(model: StoreModel): boolean;
  run(turn: Turn, signal: AbortSignal): Promise<void>;
  /** Whether the agent that started the subagent whose run this was has its report already. */
  told?(): boolean;
}

export interface ManagerOptions {
  readonly socket: string;
  readonly engines: readonly Engine[];
  readonly version: string;
  readonly signal: AbortSignal;
  readonly link?: Link;
  readonly services?: Serving;
  readonly serve?: (server: Server, signal: AbortSignal) => Promise<void>;
  readonly log?: (line: string) => void;
}

interface ManagerContext {
  readonly server: Server;
  readonly engines: readonly Engine[];
  readonly signal: AbortSignal;
  readonly log: (line: string) => void;
}

export async function runManager(options: ManagerOptions): Promise<void> {
  const { socket, engines, version, signal } = options;
  const log = options.log ?? ((line) => console.error(line));

  let retryDelayMs = INITIAL_RETRY_DELAY_MS;

  while (!signal.aborted) {
    const server = dial(socket, options.services);
    let disconnectError: unknown;
    let disconnectLink: (() => void) | undefined;
    let serveTask: Promise<void> | undefined;
    const connectionAbort = new AbortController();

    try {
      await server.call("engine.hello", { version }, { signal });
      disconnectLink = options.link?.connect(server);
      retryDelayMs = INITIAL_RETRY_DELAY_MS;

      serveTask = options.serve?.(server, connectionAbort.signal).catch((error: unknown) => {
        if (!connectionAbort.signal.aborted) {
          log(`serving the connection failed: ${errorMessage(error)}`);
        }
      });

      log(
        `connected to ${socket}, with the engines ${engines.map((engine) => engine.name).join(", ")}`,
      );
      await claimRuns({ server, engines, signal, log });
    } catch (error) {
      if (error instanceof ServerError && FATAL_ERROR_CODES.has(error.code)) throw error;
      disconnectError = error;
    } finally {
      connectionAbort.abort();
      disconnectLink?.();
      server.close();
      await serveTask;
    }

    if (signal.aborted) return;
    log(
      `the server is unreachable (${errorMessage(disconnectError)}); trying again in ${retryDelayMs} ms`,
    );
    await sleep(retryDelayMs, undefined, { signal }).catch(() => undefined);
    retryDelayMs = Math.min(retryDelayMs * 2, MAX_RETRY_DELAY_MS);
  }
}

async function claimRuns(manager: ManagerContext): Promise<never> {
  const activeClaims = new Set<Promise<void>>();

  try {
    for (;;) {
      const claimAcquired = Promise.withResolvers<void>();
      const claims = manager.server.watch("runs.claim", { wait: true }, { signal: manager.signal });
      const claimTask = holdClaim(manager, claims, claimAcquired.resolve);
      const removeClaim = (): boolean => activeClaims.delete(claimTask);

      activeClaims.add(claimTask);
      claimTask.then(removeClaim, removeClaim);
      await Promise.race([claimAcquired.promise, claimTask]);
    }
  } finally {
    await Promise.allSettled(activeClaims);
  }
}

/**
 * Opens a run on an idle chat without a message from anyone, and does its work. A chat that isn't
 * idle, or has moved past `after`, refuses it as a conflict.
 */
export async function continueChat(
  manager: Omit<ManagerContext, "engines">,
  params: Params<"runs.continue">,
  engine: Engine,
): Promise<void> {
  await holdClaim(
    { ...manager, engines: [engine] },
    manager.server.watch("runs.continue", params, { signal: manager.signal }),
    () => undefined,
  );
}

/** Makes a chat for a subagent that the agent of another chat runs inside itself, and does its work there. */
export async function delegateChat(
  manager: Omit<ManagerContext, "engines">,
  params: Params<"runs.delegate">,
  engine: Engine,
): Promise<void> {
  await holdClaim(
    { ...manager, engines: [engine] },
    manager.server.watch("runs.delegate", params, { signal: manager.signal }),
    () => undefined,
  );
}

async function holdClaim(
  manager: ManagerContext,
  claims: AsyncIterable<Events<"runs.claim">>,
  onClaimed: () => void,
): Promise<void> {
  const { signal, log } = manager;
  const claimAbort = new AbortController();
  let runId: IdRun | undefined;
  let runTask: Promise<void> | undefined;
  let claimError: unknown;

  try {
    for await (const event of claims) {
      if (runTask !== undefined) continue;
      runId = event.run.id;
      onClaimed();
      runTask = executeRun(manager, event, claimAbort.signal);
    }
  } catch (error) {
    claimError = error;
  }

  claimAbort.abort();
  await runTask;

  if (runId === undefined) {
    throw new Error(
      claimError === undefined ? "runs.claim ended without a run." : errorMessage(claimError),
      { cause: claimError },
    );
  }

  if (claimError !== undefined && !signal.aborted) {
    log(`lost the claim on ${runId} before the run ended: ${errorMessage(claimError)}`);
  }
}

async function executeRun(
  manager: ManagerContext,
  claimed: Events<"runs.claim">,
  claimSignal: AbortSignal,
): Promise<void> {
  const { server, log, engines } = manager;
  const { model } = claimed;
  const runId = claimed.run.id;
  let opened: OpenTurn | undefined;
  let error: string | undefined;
  let failure: StoreFailure | undefined;
  let resets_at: string | undefined;
  let told: boolean | undefined;

  try {
    if (model === undefined) {
      throw new Error(
        "This chat has no model and the server has no default. Choose a model, then send again.",
      );
    }
    const engine = engines.find((candidate) => candidate.answers(model));

    if (engine === undefined) {
      throw new Error(`No engine answers the provider ${model.provider}. Choose another model.`);
    }

    opened = openTurn(server, { ...claimed, model }, claimSignal);
    log(`working ${runId} of ${claimed.chat.id} with ${engine.name}`);
    await engine.run(opened.turn, claimSignal).finally(() => {
      told = engine.told?.();
    });
  } catch (thrown) {
    if (thrown instanceof ServerError && thrown.code === "ended") return;
    error = errorMessage(thrown);
    if (thrown instanceof RunFailure) {
      failure = thrown.failure;
      if (failure === "quota" && thrown.resetsAt !== undefined) {
        resets_at = new Date(thrown.resetsAt).toISOString();
      }
    }
  } finally {
    await opened?.drainProgress();
  }

  if (claimSignal.aborted) return;
  if (error !== undefined) log(`the engine failed ${runId}: ${error}`);

  try {
    await server.call(
      "runs.finish",
      { run: runId, error, failure, resets_at, told },
      { signal: manager.signal },
    );
  } catch (finishError) {
    if (!claimSignal.aborted) log(`couldn't finish ${runId}: ${errorMessage(finishError)}`);
  }
}
