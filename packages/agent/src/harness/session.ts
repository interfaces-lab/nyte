import type { ChatsEntry, IdEntry } from "@nyte-ai/sdk/server";
import { buildAgentPrompt } from "../agents/prompt.ts";
import type { AgentPrompt } from "../agents/prompt.ts";
import { renderHistory } from "../history.ts";
import { nonEmpty, parseJson, str } from "../read.ts";
import type { Turn } from "../turn.ts";

/** Where an agent's session for a chat left off, kept in a blob so a later turn can resume it. */
export interface Checkpoint {
  /** The agent's ID for the session. */
  readonly session: string;
  /** The folder the session worked in. */
  readonly cwd: string;
  /** The last chat entry the session has seen. */
  readonly lastEntry?: IdEntry;
}

const CHECKPOINT_WRITE_TIMEOUT_MS = 5000;
const REPLAY_PART_CHARS = 1000;
const STOPPED_STEER_SETTLE_MS = 250;

/** How much of a chat an external agent is given as text, to go on from or to summarize. */
export const HISTORY_CHARS = 400_000;

const checkpointBlobName = (provider: string, chatId: string): string =>
  `sessions/${provider}/${chatId}`;

/** Reads the chat's checkpoint for an agent, or undefined when it is missing or unreadable. */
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

/**
 * Saves the chat's checkpoint for an agent, or clears it when `checkpoint` is undefined. A failed
 * write is ignored.
 */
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

/**
 * Whether the turn's input comes right after `lastEntry`, so a session that has seen the chat up
 * to `lastEntry` can go on from it.
 */
export function followsEntry(turn: Turn, lastEntry: IdEntry | undefined): boolean {
  if (lastEntry === undefined) return false;
  const inputIndex = turn.history.findLastIndex((entry) => entry.id === turn.input);

  return inputIndex > 0 && turn.history[inputIndex - 1]?.id === lastEntry;
}

/** Runs `work` while the run holds the agent's process tree, so a Stop ends the tree. */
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

/**
 * The `NYTE_TREE` tag of an agent's process tree. It nests under the tag Nyte itself runs with,
 * when it has one.
 */
export function treeTag(session: string, env: NodeJS.ProcessEnv): string {
  const parent = env["NYTE_TREE"]?.trim();

  return parent === undefined || parent === "" ? `nyte-agent/${session}` : `${parent}/${session}`;
}

/** What an agent is asked when a server stop cut its run off, in place of the user's message. */
export const GO_ON =
  "The Nyte server restarted and cut you off while you worked on the user's last message above. Go on from where you were. The last thing you did may not be shown, and a tool that was still running may have done part of its work, so check before you do it again.";

/**
 * The chat before the turn's input as text, or all of it for a run that was cut off, framed for a
 * session to go on from. Undefined when nothing came before.
 */
export function formatReplayPreamble(turn: Turn): string | undefined {
  const inputIndex = turn.history.findLastIndex((entry) => entry.id === turn.input);
  const end = turn.cutOff === true ? turn.history.length : Math.max(inputIndex, 0);
  const replay = renderHistory(
    turn.history.slice(0, end).map((entry) => entry.message),
    { partChars: REPLAY_PART_CHARS, totalChars: HISTORY_CHARS },
  );

  if (replay === "") return undefined;

  return [
    "This conversation started in another session. What was said so far, for you to go on from:",
    replay,
    "End of the earlier conversation. The user's next message follows.",
  ].join("\n\n");
}

/** How a turn ended: the agent finished it, or the owner stopped it. */
export type TurnOutcome = "completed" | "stopped";

/** The part of a harness session that {@link runTurnWithSteering} drives. */
export interface SteeringSession {
  prompt(input: AgentPrompt): Promise<void>;
  steer(input: AgentPrompt): Promise<boolean>;
  interrupt(): Promise<void>;
  close(): Promise<void>;
}

/** A session parked in a {@link WarmPool} between turns. */
export interface WarmEntry {
  readonly cwd: string;
  /** The last chat entry the session has seen. */
  readonly lastEntry: IdEntry;
  readonly close: () => Promise<void>;
  readonly hasExited: () => boolean;
}

/**
 * Sessions kept open between a chat's turns, by key. A parked session closes once it has been idle
 * for the pool's time, or when another is parked under its key.
 */
export interface WarmPool<Entry extends WarmEntry> {
  /**
   * Takes the session parked under `key` when it can go on: its process lives, it works in `cwd`,
   * and the turn follows its last entry. A session that can't is closed, and undefined returned.
   */
  takeIfValid(key: string, turn: Turn, cwd: string): Promise<Entry | undefined>;
  /** Parks a session. It is closed at once when the pool is closed or keeps nothing warm. */
  park(key: string, entry: Entry): void;
  evict(key: string): Promise<void>;
  evictByPrefix(prefix: string): Promise<void>;
  /** Closes every parked session. A session parked after this is closed at once. */
  closeAll(): Promise<void>;
}

interface Parked<Entry extends WarmEntry> {
  readonly entry: Entry;
  readonly idleTimer: NodeJS.Timeout;
}

/** Makes a {@link WarmPool} that keeps a session for `idleMs`. With 0 or less, it keeps none. */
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

  return {
    async takeIfValid(key, turn, cwd) {
      const held = parked.get(key);

      if (held === undefined) return undefined;
      parked.delete(key);
      clearTimeout(held.idleTimer);

      const { entry } = held;

      if (entry.hasExited() || entry.cwd !== cwd || !followsEntry(turn, entry.lastEntry)) {
        await entry.close().catch(() => undefined);

        return undefined;
      }

      return entry;
    },

    park(key, entry) {
      if (closed || idleMs <= 0) {
        void entry.close().catch(() => undefined);

        return;
      }

      const previous = parked.get(key);

      if (previous !== undefined) {
        clearTimeout(previous.idleTimer);
        void previous.entry.close().catch(() => undefined);
      }

      const idleTimer = setTimeout(() => void evict(key), idleMs).unref();

      parked.set(key, { entry, idleTimer });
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

/**
 * Waits for a prompt to end. When `stopSignal` aborts, it interrupts the agent, and closes the
 * session if the prompt hasn't ended after `graceMs`. It resolves to `stopped` after a stop, even
 * when the prompt then fails, and rethrows a failure that came without one.
 */
export async function awaitPromptOrStop(options: {
  readonly promptPromise: Promise<void>;
  readonly stopSignal: AbortSignal;
  readonly graceMs: number;
  readonly interrupt: () => Promise<void>;
  readonly close: () => Promise<void>;
}): Promise<TurnOutcome> {
  const { promptPromise, stopSignal, graceMs, interrupt, close } = options;
  const promptSettled = promptPromise.then(
    () => undefined,
    () => undefined,
  );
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
    await Promise.race([
      promptSettled,
      new Promise<void>((resolve) => setTimeout(resolve, graceMs)),
    ]);

    return "stopped";
  } finally {
    clearTimeout(forceKillTimer);
    stopSignal.removeEventListener("abort", beginStop);
  }
}

/**
 * Runs a turn on an agent's session. While a prompt runs, the owner's new messages are steered
 * into it. A message the agent can't take, or one sent too late, goes in the next prompt, until no
 * message is left.
 */
export async function runTurnWithSteering(options: {
  readonly turn: Turn;
  readonly stopSignal: AbortSignal;
  readonly graceMs: number;
  readonly supportsImages: boolean;
  readonly initialPrompt: AgentPrompt;
  readonly session: SteeringSession;
}): Promise<TurnOutcome> {
  const { turn, stopSignal, graceMs, supportsImages, session } = options;
  let nextPrompt: AgentPrompt | undefined = options.initialPrompt;

  while (nextPrompt !== undefined) {
    const steeringAbort = new AbortController();
    const unsteeredEntriesPromise = forwardSteeredMessages(
      turn,
      session,
      supportsImages,
      steeringAbort.signal,
    );
    const promptPromise = session.prompt(nextPrompt);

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

    nextPrompt =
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
