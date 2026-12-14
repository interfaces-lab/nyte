import type { ChatsEntry, IdEntry } from "@nyte-ai/sdk/server";
import type { Listing } from "../providers/provider.ts";
import { untilAborted } from "../read.ts";
import type { Turn } from "../turn.ts";
import { buildAgentPrompt } from "./prompt.ts";
import type { AgentPrompt } from "./prompt.ts";
import { followsEntry, formatWholeTranscript } from "./session.ts";

const STOPPED_STEER_SETTLE_MS = 250;

export type TurnOutcome = "completed" | "stopped";

export interface SteeringSession {
  prompt(input: AgentPrompt): Promise<void>;
  steer(input: AgentPrompt): Promise<boolean>;
  interrupt(): Promise<void>;
  close(): Promise<void>;
}

export interface ProbeCache<Item extends { readonly id: string }, Result> {
  get(id: string): Result | undefined;
  set(id: string, result: Result): void;
  probe(
    item: Item,
    signal: AbortSignal,
    options?: { readonly forceReprobe?: boolean },
  ): Promise<Result>;
  list(): Listing;
  watch(listener: () => void): () => void;
  close(): void;
}

export function createProbeCache<Item extends { readonly id: string }, Result>(options: {
  readonly probeItem: (item: Item, signal: AbortSignal) => Promise<Result>;
  readonly buildListing: (results: ReadonlyMap<string, Result>) => Listing;
}): ProbeCache<Item, Result> {
  const { probeItem, buildListing } = options;
  const results = new Map<string, Result>();
  const inFlightProbes = new Map<string, Promise<Result>>();
  const queuedReprobes = new Map<string, Promise<Result>>();
  const watchers = new Set<() => void>();
  const shutdownController = new AbortController();

  const notifyIfChanged = (previousListingJson: string): void => {
    if (JSON.stringify(buildListing(results)) === previousListingJson) return;
    for (const listener of watchers) listener();
  };

  const set = (id: string, result: Result): void => {
    const previousListingJson = JSON.stringify(buildListing(results));

    results.set(id, result);
    notifyIfChanged(previousListingJson);
  };

  const startProbe = (item: Item): Promise<Result> => {
    const promise = probeItem(item, shutdownController.signal)
      .then((result) => {
        if (!shutdownController.signal.aborted) set(item.id, result);

        return result;
      })
      .finally(() => {
        if (inFlightProbes.get(item.id) === promise) inFlightProbes.delete(item.id);
      });

    inFlightProbes.set(item.id, promise);

    return promise;
  };

  const probe = (
    item: Item,
    signal: AbortSignal,
    probeOptions: { readonly forceReprobe?: boolean } = {},
  ): Promise<Result> => {
    signal.throwIfAborted();
    if (shutdownController.signal.aborted) {
      return Promise.reject(new Error("The engine is closing."));
    }

    const inFlight = inFlightProbes.get(item.id);

    if (inFlight !== undefined) {
      if (probeOptions.forceReprobe !== true) return untilAborted(inFlight, signal);

      let queued = queuedReprobes.get(item.id);

      if (queued === undefined) {
        queued = inFlight
          .catch(() => undefined)
          .then(() => {
            queuedReprobes.delete(item.id);
            if (shutdownController.signal.aborted) throw new Error("The engine is closing.");

            return startProbe(item);
          });
        queuedReprobes.set(item.id, queued);
      }

      return untilAborted(queued, signal);
    }

    return untilAborted(startProbe(item), signal);
  };

  return {
    get: (id) => results.get(id),
    set,
    probe,
    list: () => buildListing(results),
    watch(listener) {
      watchers.add(listener);

      return () => watchers.delete(listener);
    },
    close() {
      shutdownController.abort();
    },
  };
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
      if (idleMs <= 0) {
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
      const entries = [...parked.values()];

      parked.clear();
      for (const held of entries) clearTimeout(held.idleTimer);
      await Promise.allSettled(entries.map((held) => held.entry.close()));
    },
  };
}

export function buildCompactionPrompt(turn: Turn): string {
  const transcript = formatWholeTranscript(turn);

  if (transcript === "") throw new Error("There is nothing in this chat to summarize.");
  const customInstructions = turn.compaction?.instructions?.trim() ?? "";

  return [
    "Summarize the conversation below so another session can pick up the work. Keep decisions, file paths, open tasks, and what the user asked for. Answer with only the summary.",
    customInstructions === ""
      ? undefined
      : `What the summary must keep in mind:\n${customInstructions}`,
    transcript,
  ]
    .filter((section) => section !== undefined)
    .join("\n\n");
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
