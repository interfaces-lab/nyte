import { setTimeout as sleep } from "node:timers/promises";
import { ServerError } from "@nyte-ai/sdk/server";
import type { ChatsEntry, IdEntry, Params } from "@nyte-ai/sdk/server";
import { buildAgentPrompt } from "../agents/prompt.ts";
import type { AgentPrompt } from "../agents/prompt.ts";
import type { Link } from "../link.ts";
import { holdRun } from "../manager.ts";
import type { Engine } from "../manager.ts";
import { nonEmpty, parseJson, str } from "../read.ts";
import type { Turn } from "../turn.ts";
import { missedEntries } from "./handoff.ts";

export interface Checkpoint {
  readonly session: string;
  readonly cwd: string;
  readonly lastEntry?: IdEntry;
}

const CHECKPOINT_WRITE_TIMEOUT_MS = 5000;
const STOPPED_STEER_SETTLE_MS = 250;
const CONTINUE_FIRST_WAIT_MS = 50;
const CONTINUE_MAX_WAIT_MS = 5000;

const checkpointBlobName = (provider: string, chatId: string): string =>
  `sessions/${provider}/${chatId}`;

export async function readCheckpoint(
  turn: Pick<Turn, "chat" | "readBlob">,
  provider: string,
  signal?: AbortSignal,
): Promise<Checkpoint | undefined> {
  try {
    const raw = await turn.readBlob(checkpointBlobName(provider, turn.chat.id), signal);

    if (raw === undefined) return undefined;
    const parsed = parseJson(raw);

    if (parsed === undefined) return undefined;
    const session = nonEmpty(parsed["session"]);
    const cwd = str(parsed["cwd"]);

    if (session === undefined || cwd === undefined) return undefined;

    return { session, cwd, lastEntry: nonEmpty(parsed["lastEntry"]) };
  } catch {
    return undefined;
  }
}

export async function writeCheckpoint(
  turn: Pick<Turn, "chat" | "writeBlob">,
  provider: string,
  checkpoint: Checkpoint | undefined,
): Promise<void> {
  try {
    await turn.writeBlob(
      checkpointBlobName(provider, turn.chat.id),
      checkpoint === undefined ? "{}" : JSON.stringify(checkpoint),
      AbortSignal.timeout(CHECKPOINT_WRITE_TIMEOUT_MS),
    );
  } catch {}
}

export async function underHold<Result>(
  turn: Turn,
  tree: string,
  work: () => Promise<Result>,
): Promise<Result> {
  const release = await turn.hold(tree);

  try {
    return await work();
  } finally {
    await release();
  }
}

/** Does an engine's work in a run that goes on from wherever its chat is, once no other run is live there. */
export async function continueRun(
  manager: {
    readonly link: Link;
    readonly signal: AbortSignal;
    readonly log: (line: string) => void;
  },
  params: Params<"runs.continue">,
  engine: Engine,
  wanted: () => boolean = () => true,
): Promise<void> {
  const { link, signal, log } = manager;

  for (
    let wait = CONTINUE_FIRST_WAIT_MS;
    wanted();
    wait = Math.min(wait * 2, CONTINUE_MAX_WAIT_MS)
  ) {
    const server = await link.server(signal);

    try {
      await holdRun(
        { server, signal, log },
        server.watch("runs.continue", params, { signal }),
        engine,
      );

      return;
    } catch (error) {
      const refusal = error instanceof Error ? error.cause : undefined;

      if (!(refusal instanceof ServerError && refusal.code === "conflict")) throw error;
    }
    await sleep(wait, undefined, { signal });
  }
}

export function treeTag(session: string, env: NodeJS.ProcessEnv): string {
  const parent = env["NYTE_TREE"]?.trim();

  return parent === undefined || parent === "" ? `nyte-agent/${session}` : `${parent}/${session}`;
}

export type TurnOutcome = "completed" | "stopped";

export interface SteeringSession {
  prompt(input: AgentPrompt): Promise<void>;
  steer(input: AgentPrompt): Promise<boolean>;
  interrupt(): Promise<void>;
  close(): Promise<void>;
}

export interface WarmEntry {
  readonly cwd: string;
  readonly lastEntry: IdEntry | undefined;
  /** What was added to the agent's system prompt when its session opened, which is for as long as it is open. */
  readonly instructions: string | undefined;
  readonly close: () => Promise<void>;
  readonly hasExited: () => boolean;
  readonly isBusy: () => boolean;
}

export interface WarmPool<Entry extends WarmEntry> {
  takeIfValid(
    key: string,
    turn: Turn,
    asked: Pick<Entry, "cwd" | "instructions">,
  ): Promise<Entry | undefined>;
  /** The parked entry itself, for a run that goes on from where it stopped. */
  take(key: string): Entry | undefined;
  peek(key: string): Entry | undefined;
  park(key: string, entry: Entry): void;
  evict(key: string): Promise<void>;
  evictByPrefix(prefix: string): Promise<void>;
  closeAll(): Promise<void>;
}

interface Parked<Entry extends WarmEntry> {
  readonly entry: Entry;
  idleTimer: NodeJS.Timeout;
}

export function createWarmPool<Entry extends WarmEntry>(idleMs: number): WarmPool<Entry> {
  const parked = new Map<string, Parked<Entry>>();
  let closed = false;

  const evict = async (key: string): Promise<void> => {
    const held = parked.get(key);

    if (held === undefined) return;
    parked.delete(key);
    clearTimeout(held.idleTimer);
    await held.entry.close().catch(() => undefined);
  };

  const take = (key: string): Entry | undefined => {
    const held = parked.get(key);

    if (held === undefined) return undefined;
    parked.delete(key);
    clearTimeout(held.idleTimer);

    return held.entry;
  };

  const evictOnceIdle = (key: string): NodeJS.Timeout =>
    setTimeout(() => {
      const held = parked.get(key);

      if (held?.entry.isBusy() === true) held.idleTimer = evictOnceIdle(key);
      else void evict(key);
    }, idleMs).unref();

  return {
    take,
    peek: (key) => parked.get(key)?.entry,

    async takeIfValid(key, turn, asked) {
      const entry = take(key);

      if (entry === undefined) return undefined;

      if (
        entry.hasExited() ||
        entry.cwd !== asked.cwd ||
        (entry.instructions !== asked.instructions && !entry.isBusy()) ||
        (missedEntries(turn, entry.lastEntry) === undefined &&
          !(entry.isBusy() && turn.history.some(({ message }) => message.role === "compaction")))
      ) {
        await entry.close().catch(() => undefined);

        return undefined;
      }

      return entry;
    },

    park(key, entry) {
      if (closed || (idleMs <= 0 && !entry.isBusy())) {
        void entry.close().catch(() => undefined);

        return;
      }

      const previous = parked.get(key);

      if (previous !== undefined) {
        clearTimeout(previous.idleTimer);
        void previous.entry.close().catch(() => undefined);
      }

      parked.set(key, { entry, idleTimer: evictOnceIdle(key) });
    },

    evict,

    async evictByPrefix(prefix) {
      const keys = [...parked.keys()].filter((key) => key.startsWith(prefix));

      await Promise.allSettled(keys.map((key) => evict(key)));
    },

    async closeAll() {
      closed = true;
      const entries = [...parked.values()];

      parked.clear();
      for (const held of entries) clearTimeout(held.idleTimer);
      await Promise.allSettled(entries.map((held) => held.entry.close()));
    },
  };
}

export async function awaitPromptOrStop(options: {
  readonly promptPromise: Promise<void>;
  readonly stopSignal: AbortSignal;
  readonly graceMs: number;
  readonly interrupt: () => Promise<void>;
  readonly close: () => Promise<void>;
}): Promise<TurnOutcome> {
  const { promptPromise, stopSignal, graceMs, interrupt, close } = options;
  let stopped = false;
  let forceKillTimer: ReturnType<typeof setTimeout> | undefined;

  const beginStop = (): void => {
    if (stopped) return;
    stopped = true;
    forceKillTimer = setTimeout(() => void close().catch(() => undefined), graceMs);
    void interrupt().catch(() => undefined);
  };

  if (stopSignal.aborted) beginStop();
  else stopSignal.addEventListener("abort", beginStop, { once: true });

  try {
    await promptPromise;

    return stopped ? "stopped" : "completed";
  } catch (error) {
    if (!stopped) throw error;

    return "stopped";
  } finally {
    clearTimeout(forceKillTimer);
    stopSignal.removeEventListener("abort", beginStop);
  }
}

export async function runTurnWithSteering(options: {
  readonly turn: Turn;
  readonly stopSignal: AbortSignal;
  readonly graceMs: number;
  readonly supportsImages: boolean;
  /** What to start with, or how to join a turn the agent began by itself. */
  readonly start: AgentPrompt | (() => Promise<void>);
  readonly session: SteeringSession;
}): Promise<TurnOutcome> {
  const { turn, stopSignal, graceMs, supportsImages, session } = options;
  let next: AgentPrompt | (() => Promise<void>) | undefined = options.start;

  while (next !== undefined) {
    // WARNING: an interrupt can overtake a prompt sent along with it, which the agent would then answer.
    if (stopSignal.aborted && typeof next !== "function") return "stopped";
    const steeringAbort = new AbortController();
    const unsteeredEntriesPromise = forwardSteeredMessages(
      turn,
      session,
      supportsImages,
      steeringAbort.signal,
    );
    const promptPromise = typeof next === "function" ? next() : session.prompt(next);

    let outcome: TurnOutcome;

    try {
      outcome = await awaitPromptOrStop({
        promptPromise,
        stopSignal,
        graceMs,
        interrupt: () => session.interrupt(),
        close: () => session.close(),
      });
    } finally {
      steeringAbort.abort();
      if (!stopSignal.aborted) {
        await unsteeredEntriesPromise.catch(() => undefined);
      }
    }

    if (outcome === "stopped") {
      await Promise.race([
        unsteeredEntriesPromise.catch(() => undefined),
        new Promise<void>((resolve) => setTimeout(resolve, STOPPED_STEER_SETTLE_MS)),
      ]);

      return "stopped";
    }

    const pendingEntries = await unsteeredEntriesPromise;
    const lateUserEntries = (await turn.take()).filter((entry) => entry.message.role === "user");
    const followUpEntries = [...pendingEntries, ...lateUserEntries];

    next =
      followUpEntries.length === 0
        ? undefined
        : await buildAgentPrompt(followUpEntries, turn, { images: supportsImages });
  }

  return "completed";
}

async function forwardSteeredMessages(
  turn: Turn,
  session: SteeringSession,
  supportsImages: boolean,
  signal: AbortSignal,
): Promise<ChatsEntry[]> {
  const unsteered: ChatsEntry[] = [];

  while (!signal.aborted) {
    let entries: ChatsEntry[];

    try {
      entries = await turn.take({ wait: true, signal });
    } catch {
      return unsteered;
    }

    if (entries.length === 0) return unsteered;
    const userEntries = entries.filter((entry) => entry.message.role === "user");

    if (userEntries.length === 0) continue;
    if (signal.aborted) {
      unsteered.push(...userEntries);

      return unsteered;
    }

    const input = await buildAgentPrompt(userEntries, turn, { images: supportsImages });
    const accepted = await session.steer(input).catch(() => false);

    if (!accepted) {
      unsteered.push(...userEntries);

      return unsteered;
    }
  }

  return unsteered;
}
