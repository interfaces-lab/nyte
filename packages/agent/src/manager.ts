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
import { RunFailure } from "./run-failure.ts";
import { openTurn } from "./turn.ts";
import type { OpenTurn, Turn } from "./turn.ts";

const FIRST_RETRY_MS = 100;

const LAST_RETRY_MS = 5000;

const REFUSED_FOR_GOOD: ReadonlySet<string> = new Set(["bad_request", "denied"]);

export interface Engine {
  /** What the worker's log calls the engine. */
  readonly name: string;
  /**
   * Whether this engine answers runs on the model: a chat's engine is the one that answers its
   * model's provider. The first engine offered that does gets the run.
   */
  answers(model: StoreModel): boolean;
  /**
   * Answers one run. When it resolves the run is completed, and when it rejects the run fails with
   * the error's message. `signal` aborts when the claim ends, because the owner stopped the run,
   * the connection went or the worker is going away. The claim took the run with it, so it is no
   * longer the engine's to write to: return promptly, and whatever comes back is dropped. So is a
   * `ServerError` with the code `ended`, which a turn's methods reject with once the run is
   * stopping.
   */
  run(turn: Turn, signal: AbortSignal): Promise<void>;
}

export interface ManagerOptions {
  /** The server's engine socket, `$NYTE_HOME/server/engine.sock`. */
  readonly socket: string;
  /** Asked in order which of them answers a run's model. */
  readonly engines: readonly Engine[];
  readonly version: string;
  /** Aborting lets go of every run, which the server then fails as interrupted. */
  readonly signal: AbortSignal;
  /** Connected for as long as the server holds the worker's hello, for what works outside a run. */
  readonly link?: Link;
  readonly services?: Serving;
  /**
   * Runs beside the claims on each connection, once the server has taken the hello. Its signal
   * aborts when the connection ends; what it rejects with is logged.
   */
  readonly serve?: (server: Server, signal: AbortSignal) => Promise<void>;
  /** Takes one line about the connection or a run. Lines go to stderr without it. */
  readonly log?: (line: string) => void;
}

interface Manager {
  readonly server: Server;
  readonly engines: readonly Engine[];
  readonly signal: AbortSignal;
  readonly log: (line: string) => void;
}

/**
 * Works the server's runs until the signal aborts: says hello, claims each queued run and hands it
 * to an engine, and connects again with backoff whenever the server goes away. One claim is always
 * waiting for the next run while earlier ones are worked, so runs are answered side by side.
 * Resolves once every engine has returned from the runs it was working. Rejects when the server
 * refuses the hello for a reason a retry can't fix, such as a version that isn't the server's own.
 */
export async function runManager(options: ManagerOptions): Promise<void> {
  const { socket, engines, version, signal } = options;
  const log = options.log ?? ((line) => console.error(line));

  if (engines.length === 0) throw new Error("The manager has no engines to offer.");

  let wait = FIRST_RETRY_MS;

  while (!signal.aborted) {
    const server = dial(socket, options.services);
    let lost: unknown;
    let disconnect: (() => void) | undefined;
    let served: Promise<void> | undefined;
    const connection = new AbortController();

    try {
      await server.call("engine.hello", { version }, { signal });
      disconnect = options.link?.connect(server);
      wait = FIRST_RETRY_MS;

      served = options.serve?.(server, connection.signal).catch((error: unknown) => {
        if (!connection.signal.aborted) log(`serving the connection failed: ${reason(error)}`);
      });

      log(
        `connected to ${socket}, with the engines ${engines.map((engine) => engine.name).join(", ")}`,
      );
      await claimRuns({ server, engines, signal, log });
    } catch (error) {
      if (error instanceof ServerError && REFUSED_FOR_GOOD.has(error.code)) throw error;
      lost = error;
    } finally {
      connection.abort();
      disconnect?.();
      server.close();
      await served;
    }

    if (signal.aborted) return;
    log(`the server is unreachable (${reason(lost)}); trying again in ${wait} ms`);
    await sleep(wait, undefined, { signal }).catch(() => undefined);
    wait = Math.min(wait * 2, LAST_RETRY_MS);
  }
}

async function claimRuns(manager: Manager): Promise<never> {
  const held = new Set<Promise<void>>();

  try {
    for (;;) {
      const inHand = Promise.withResolvers<void>();
      const claim = holdClaim(manager, inHand.resolve);
      const settled = (): boolean => held.delete(claim);

      held.add(claim);
      claim.then(settled, settled);
      await Promise.race([inHand.promise, claim]);
    }
  } finally {
    await Promise.allSettled(held);
  }
}

async function holdClaim(manager: Manager, inHand: () => void): Promise<void> {
  const { server, signal, log } = manager;
  const claim = new AbortController();
  let run: IdRun | undefined;
  let working: Promise<void> | undefined;
  let lost: unknown;

  try {
    for await (const event of server.watch("runs.claim", { wait: true }, { signal })) {
      if (working !== undefined) continue;
      run = event.run.id;
      inHand();
      working = workRun(manager, event, claim.signal);
    }
  } catch (error) {
    lost = error;
  }

  claim.abort();
  await working;

  if (run === undefined) {
    throw new Error(lost === undefined ? "runs.claim ended without a run." : reason(lost), {
      cause: lost,
    });
  }

  if (lost !== undefined && !signal.aborted) {
    log(`lost the claim on ${run} before the run ended: ${reason(lost)}`);
  }
}

async function workRun(
  manager: Manager,
  got: Events<"runs.claim">,
  claim: AbortSignal,
): Promise<void> {
  const open = openTurn(manager.server, got, claim);

  try {
    await answerRun(manager, got, open, claim);
  } finally {
    open.end();
  }
}

async function answerRun(
  manager: Manager,
  got: Events<"runs.claim">,
  open: OpenTurn,
  claim: AbortSignal,
): Promise<void> {
  const { server, log } = manager;
  const run = got.run.id;
  let error: string | undefined;
  let failure: StoreFailure | undefined;
  let resets_at: string | undefined;

  try {
    const engine = chosen(manager.engines, got.model);

    log(`working ${run} of ${got.chat.id} with ${engine.name}`);
    await engine.run(open.turn, claim);
  } catch (thrown) {
    if (thrown instanceof ServerError && thrown.code === "ended") return;
    error = reason(thrown);
    if (thrown instanceof RunFailure) {
      failure = thrown.failure;
      if (failure === "quota" && thrown.resetsAt !== undefined) {
        resets_at = new Date(thrown.resetsAt).toISOString();
      }
    }
  } finally {
    await open.settled();
  }

  if (claim.aborted) return;
  if (error !== undefined) log(`the engine failed ${run}: ${error}`);

  try {
    // WARNING: Finishing ends the claim before the run is saved as ended, so the call must outlive it: until it answers, the chat can't be continued.
    await finish(server, { run, error, failure, resets_at }, manager.signal);
  } catch (refused) {
    if (!claim.aborted) log(`couldn't finish ${run}: ${reason(refused)}`);
  }
}

async function finish(
  server: Server,
  ended: Params<"runs.finish">,
  signal: AbortSignal,
): Promise<void> {
  try {
    await server.call("runs.finish", ended, { signal });
  } catch (refused) {
    if (!(refused instanceof ServerError && refused.code === "bad_request")) throw refused;
    if (ended.failure === undefined) throw refused;
    await server.call("runs.finish", { run: ended.run, error: ended.error }, { signal });
  }
}

function chosen(engines: readonly Engine[], model: StoreModel | undefined): Engine {
  if (model === undefined) {
    throw new Error(
      "This chat has no model and the server has no default. Choose a model, then send again.",
    );
  }

  const engine = engines.find((offered) => offered.answers(model));

  if (engine === undefined) {
    throw new Error(`No engine answers the provider ${model.provider}. Choose another model.`);
  }

  return engine;
}

function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
