import type { ChatsEntry, IdEntry } from "@nyte-ai/sdk/server";
import { buildAgentPrompt } from "../agents/prompt.ts";
import type { AgentPrompt } from "../agents/prompt.ts";
import { renderHistory } from "../history.ts";
import { nonEmpty, parseJson, str } from "../read.ts";
import type { Turn } from "../turn.ts";

export interface Checkpoint {
  readonly session: string;
  readonly cwd: string;
  readonly lastEntry?: IdEntry;
}

const CHECKPOINT_WRITE_TIMEOUT_MS = 5000;
const REPLAY_PART_CHARS = 1000;
const STOPPED_STEER_SETTLE_MS = 250;

/** How much of a chat an external agent is given as text, to go on from or to summarize. */
export const HISTORY_CHARS = 400_000;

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

export function followsEntry(turn: Turn, lastEntry: IdEntry | undefined): boolean {
  if (lastEntry === undefined) return false;
  const inputIndex = turn.history.findLastIndex((entry) => entry.id === turn.input);

  return inputIndex > 0 && turn.history[inputIndex - 1]?.id === lastEntry;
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

export function treeTag(session: string, env: NodeJS.ProcessEnv = process.env): string {
  const parent = env["NYTE_TREE"]?.trim();

  return parent === undefined || parent === "" ? `nyte-agent/${session}` : `${parent}/${session}`;
}

export function formatReplayPreamble(turn: Turn): string | undefined {
  const inputIndex = turn.history.findLastIndex((entry) => entry.id === turn.input);
  const replay = renderHistory(
    (inputIndex > 0 ? turn.history.slice(0, inputIndex) : []).map((entry) => entry.message),
    { partChars: REPLAY_PART_CHARS, totalChars: HISTORY_CHARS },
  );

  if (replay === "") return undefined;

  return [
    "This conversation started in another session. What was said so far, for you to go on from:",
    replay,
    "End of the earlier conversation. The user's next message follows.",
  ].join("\n\n");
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
  readonly lastEntry: IdEntry;
  readonly close: () => Promise<void>;
  readonly hasExited: () => boolean;
}

export interface WarmPool<Entry extends WarmEntry> {
  takeIfValid(key: string, turn: Turn, cwd: string): Promise<Entry | undefined>;
  park(key: string, entry: Entry): void;
  evict(key: string): Promise<void>;
  evictByPrefix(prefix: string): Promise<void>;
  closeAll(): Promise<void>;
}

interface Parked<Entry extends WarmEntry> {
  readonly entry: Entry;
  readonly idleTimer: NodeJS.Timeout;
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
