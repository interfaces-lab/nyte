import { setTimeout as sleep } from "node:timers/promises";
import { ServerError } from "@nyte-ai/sdk/server";
import type { ChatsEntry, IdEntry, Params } from "@nyte-ai/sdk/server";
import { buildAgentPrompt } from "../agents/prompt.ts";
import type { AgentPrompt } from "../agents/prompt.ts";
import type { Link } from "../link.ts";
import { holdRun } from "../manager.ts";
import type { Engine } from "../manager.ts";
import { nonEmpty, parseJson, records, str } from "../read.ts";
import type { Turn } from "../turn.ts";
import { historyEnd, missedEntries } from "./handoff.ts";
import type {
  FolderTrust,
  Harness,
  HarnessSession,
  NativeResume,
  SessionModel,
} from "./harness.ts";

/** One clean turn recorded in a checkpoint, mapping a chat entry to the native session point it reached. */
export interface CheckpointTurn {
  readonly entry: IdEntry;
  readonly session: string;
  readonly at: string;
}

export interface Checkpoint {
  readonly session: string;
  readonly cwd: string;
  readonly lastEntry?: IdEntry;
  readonly turns?: readonly CheckpointTurn[];
}

const CHECKPOINT_WRITE_TIMEOUT_MS = 5000;
const STOPPED_STEER_SETTLE_MS = 250;
const CLOSE_LIMIT_MS = 3000;
const CONFIGURE_GRACE_MS = 1000;
const CONTINUE_FIRST_WAIT_MS = 50;
const CONTINUE_MAX_WAIT_MS = 5000;

const checkpointBlobName = (provider: string, chatId: string): string =>
  `sessions/${provider}/${chatId}`;

export async function readCheckpoint(
  turn: { readonly chat: Pick<Turn["chat"], "id">; readonly readBlob: Turn["readBlob"] },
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
    const lastEntry = nonEmpty(parsed["lastEntry"]);
    const rawTurns = parsed["turns"];
    const turns =
      rawTurns === undefined
        ? undefined
        : records(rawTurns).flatMap((item): CheckpointTurn[] => {
            const entry = nonEmpty(item["entry"]);
            const turnSession = nonEmpty(item["session"]);
            const at = nonEmpty(item["at"]);

            return entry !== undefined && turnSession !== undefined && at !== undefined
              ? [{ entry, session: turnSession, at }]
              : [];
          });

    return {
      session,
      cwd,
      ...(lastEntry === undefined ? {} : { lastEntry }),
      ...(turns === undefined ? {} : { turns }),
    };
  } catch {
    return undefined;
  }
}

/** Chooses whether the next run continues the saved session or forks from an earlier clean turn. */
export function planResume(
  checkpoint: Checkpoint | undefined,
  turn: Pick<Turn, "history" | "input" | "cutOff" | "compaction">,
  cwd: string,
): { readonly resume: NativeResume; readonly seen: IdEntry } | undefined {
  if (checkpoint === undefined || checkpoint.cwd !== cwd) return undefined;
  if (
    checkpoint.lastEntry !== undefined &&
    (turn.compaction === undefined
      ? missedEntries(turn, checkpoint.lastEntry) !== undefined
      : turn.history.at(-1)?.id === checkpoint.lastEntry)
  ) {
    return {
      resume: { kind: "continue", session: checkpoint.session },
      seen: checkpoint.lastEntry,
    };
  }
  if (checkpoint.turns === undefined) return undefined;
  const byEntry = new Map(checkpoint.turns.map((item) => [item.entry, item]));
  const end = turn.compaction === undefined ? historyEnd(turn) : turn.history.length;

  for (const entry of turn.history.slice(0, end).toReversed()) {
    const found = byEntry.get(entry.id);

    if (found !== undefined) {
      return {
        resume: { kind: "fork", session: found.session, at: found.at },
        seen: found.entry,
      };
    }
    if (entry.message.role === "compaction") break;
  }

  return undefined;
}

/** Appends a forkable turn point to the checkpoint history, keeping the latest 256. */
export function recordTurn(
  turns: readonly CheckpointTurn[],
  entry: IdEntry | undefined,
  session: string | undefined,
  at: string | undefined,
): readonly CheckpointTurn[] {
  return entry !== undefined && session !== undefined && at !== undefined
    ? [...turns, { entry, session, at }].slice(-256)
    : turns;
}

/** Builds the checkpoint to save for an opened session. */
export function buildCheckpoint(opened: {
  readonly session: Pick<HarnessSession, "id">;
  readonly cwd: string;
  readonly lastEntry: IdEntry | undefined;
  readonly turns: readonly CheckpointTurn[];
}): Checkpoint | undefined {
  const session = opened.session.id ?? opened.turns.at(-1)?.session;

  if (session === undefined) return undefined;

  return {
    session,
    cwd: opened.cwd,
    ...(opened.session.id === undefined || opened.lastEntry === undefined
      ? {}
      : { lastEntry: opened.lastEntry }),
    ...(opened.turns.length === 0 ? {} : { turns: opened.turns }),
  };
}

/** Saves a checkpoint and throws if the server refuses or times out. */
export async function saveCheckpoint(
  turn: Pick<Turn, "chat" | "writeBlob">,
  provider: string,
  checkpoint: Checkpoint | undefined,
): Promise<void> {
  await turn.writeBlob(
    checkpointBlobName(provider, turn.chat.id),
    checkpoint === undefined ? "{}" : JSON.stringify(checkpoint),
    AbortSignal.timeout(CHECKPOINT_WRITE_TIMEOUT_MS),
  );
}

/** Saves a checkpoint, ignoring server failures. */
export async function writeCheckpoint(
  turn: Pick<Turn, "chat" | "writeBlob">,
  provider: string,
  checkpoint: Checkpoint | undefined,
): Promise<void> {
  await saveCheckpoint(turn, provider, checkpoint).catch(() => undefined);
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
  readonly close: () => Promise<void>;
  readonly hasExited: () => boolean;
  readonly isBusy: () => boolean;
}

export interface WarmPool<Entry extends WarmEntry> {
  takeIfValid(key: string, turn: Turn, cwd: string): Promise<Entry | undefined>;
  /** The parked entry itself, for a run that goes on from where it stopped. */
  take(key: string): Entry | undefined;
  peek(key: string): Entry | undefined;
  park(key: string, entry: Entry, whileViewed?: WhileViewed): void;
  evict(key: string): Promise<void>;
  evictByPrefix(prefix: string): Promise<void>;
  /** Whether closing any of these would cut off work. */
  busy(prefix: string): boolean;
  closeAll(): Promise<void>;
}

type WhileViewed = (signal: AbortSignal) => Promise<void>;

interface Parked<Entry extends WarmEntry> {
  readonly entry: Entry;
  idleTimer: NodeJS.Timeout;
  viewing?: AbortController;
}

const IDLE_MS = 10 * 60_000;
const RESUMABLE_IDLE_MS = 2 * 60_000;
const VIEWED_IDLE_MS = 8 * 60_000;

/** Keeps idle sessions available for reuse without closing a busy agent. */
export function createWarmPool<Entry extends WarmEntry>(idleMs?: number): WarmPool<Entry> {
  const parked = new Map<string, Parked<Entry>>();
  let closed = false;

  const take = (key: string): Entry | undefined => {
    const held = parked.get(key);

    if (held === undefined) return undefined;
    parked.delete(key);
    clearTimeout(held.idleTimer);
    held.viewing?.abort();

    return held.entry;
  };

  const evict = async (key: string): Promise<void> => {
    await take(key)
      ?.close()
      .catch(() => undefined);
  };

  const park = (key: string, entry: Entry, whileViewed?: WhileViewed): void => {
    if (closed || (idleMs !== undefined && idleMs <= 0 && !entry.isBusy())) {
      void entry.close().catch(() => undefined);
      return;
    }
    if (parked.has(key)) void evict(key);
    const delay = idleMs ?? (whileViewed === undefined ? IDLE_MS : RESUMABLE_IDLE_MS);
    const deadline = Date.now() + VIEWED_IDLE_MS;
    const schedule = (): NodeJS.Timeout => setTimeout(() => void check(), delay).unref();
    const check = async (): Promise<void> => {
      const remaining = deadline - Date.now();

      if (idleMs === undefined && whileViewed !== undefined && remaining > 0 && !entry.isBusy()) {
        const viewing = new AbortController();

        held.viewing = viewing;
        held.idleTimer = setTimeout(() => viewing.abort(), remaining).unref();
        await whileViewed(viewing.signal).catch(() => undefined);
        if (parked.get(key) !== held) return;
        clearTimeout(held.idleTimer);
        held.viewing = undefined;
      }
      if (entry.isBusy()) held.idleTimer = schedule();
      else await evict(key);
    };
    const held: Parked<Entry> = { entry, idleTimer: schedule() };

    parked.set(key, held);
  };

  return {
    take,
    peek: (key) => parked.get(key)?.entry,

    async takeIfValid(key, turn, cwd) {
      const entry = take(key);

      if (entry === undefined) return undefined;

      if (
        entry.hasExited() ||
        entry.cwd !== cwd ||
        (missedEntries(turn, entry.lastEntry) === undefined &&
          !(entry.isBusy() && turn.history.some(({ message }) => message.role === "compaction")))
      ) {
        await entry.close().catch(() => undefined);

        return undefined;
      }

      return entry;
    },

    park,

    evict,

    async evictByPrefix(prefix) {
      const keys = [...parked.keys()].filter((key) => key.startsWith(prefix));

      await Promise.allSettled(keys.map((key) => evict(key)));
    },

    busy: (prefix) =>
      [...parked].some(([key, { entry }]) => key.startsWith(prefix) && entry.isBusy()),

    async closeAll() {
      closed = true;
      await Promise.allSettled([...parked.keys()].map(evict));
    },
  };
}

/** Closes a session once, and waits for that only so long. */
export function closeOnce(session: { close(): Promise<void> }): () => Promise<void> {
  let closing: Promise<void> | undefined;

  return () => {
    closing ??= Promise.race([
      session.close().catch(() => undefined),
      sleep(CLOSE_LIMIT_MS, undefined, { ref: false }),
    ]);

    return closing;
  };
}

/** Waits for a prompt, or after a Stop for `graceMs` and the close at most, whatever the agent answers. */
export async function awaitPromptOrStop(options: {
  readonly promptPromise: Promise<void>;
  readonly stopSignal: AbortSignal;
  readonly graceMs: number;
  readonly interrupt: () => Promise<void>;
  /** Settles within a limit of its own, as `closeOnce` has it. */
  readonly close: () => Promise<void>;
}): Promise<TurnOutcome> {
  const { promptPromise, stopSignal, graceMs, interrupt, close } = options;
  const closed = Promise.withResolvers<void>();
  let stopped = false;
  let forceKillTimer: ReturnType<typeof setTimeout> | undefined;

  const beginStop = (): void => {
    if (stopped) return;
    stopped = true;
    forceKillTimer = setTimeout(() => {
      void close()
        .catch(() => undefined)
        .then(() => sleep(STOPPED_STEER_SETTLE_MS))
        .then(closed.resolve);
    }, graceMs);
    void interrupt().catch(() => undefined);
  };

  if (stopSignal.aborted) beginStop();
  else stopSignal.addEventListener("abort", beginStop, { once: true });

  try {
    await Promise.race([promptPromise, closed.promise]);

    return stopped ? "stopped" : "completed";
  } catch (error) {
    if (!stopped) throw error;

    return "stopped";
  } finally {
    clearTimeout(forceKillTimer);
    stopSignal.removeEventListener("abort", beginStop);
  }
}

/** Has a kept session take the run's model, or closes it when it answers neither that nor a Stop meanwhile. */
export function configureOrStop(
  opened: { readonly session: HarnessSession; readonly end: () => Promise<void> },
  model: SessionModel,
  stopSignal: AbortSignal,
): Promise<TurnOutcome> {
  return awaitPromptOrStop({
    promptPromise: opened.session.configure(model, stopSignal),
    stopSignal,
    graceMs: CONFIGURE_GRACE_MS,
    interrupt: async () => undefined,
    close: opened.end,
  });
}

async function settleOrStop<Result>(
  work: Promise<Result>,
  stopSignal: AbortSignal,
): Promise<Result | undefined> {
  const waited = new AbortController();
  const stopped = Promise.withResolvers<undefined>();
  const onStop = (): void => {
    setTimeout(() => stopped.resolve(undefined), STOPPED_STEER_SETTLE_MS);
  };

  if (stopSignal.aborted) onStop();
  else stopSignal.addEventListener("abort", onStop, { once: true, signal: waited.signal });

  try {
    return await Promise.race([work, stopped.promise]);
  } finally {
    waited.abort();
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
      // WARNING: an agent can leave a steer unanswered for good, also after its turn is over.
      await settleOrStop(
        unsteeredEntriesPromise.catch(() => undefined),
        stopSignal,
      );
    }

    if (outcome === "stopped" || stopSignal.aborted) return "stopped";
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
      await turn.waitSteers(signal);
      entries = await turn.take();
    } catch {
      return unsteered;
    }

    if (entries.length === 0) continue;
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

export function findTrust(turn: Turn, harness: Harness): FolderTrust | undefined {
  if (harness.heedsTrust !== true) return undefined;

  return { untrusted: turn.untrusted === true, distrust: turn.distrust ?? [] };
}
