import { parsePatchFiles } from "@nyte-ai/ui/diffs";
import type { FileDiffMetadata } from "@nyte-ai/ui/diffs";
import type { WorkspaceChanged as HostPatch } from "@nyte-ai/sdk/server";
import { changedStatus, patchContent } from "@nyte-ai/sdk/view";
import type { FileStatus } from "@nyte-ai/sdk/view";
import { listenerSet } from "../lib/listener-set.ts";

export const PATCH_READ_MAX = 50;

export type PatchEntry =
  | {
      readonly kind: "ready";
      readonly patch: string;
      readonly digest: string;
      readonly files: readonly FileDiffMetadata[];
      readonly added: number;
      readonly removed: number;
    }
  | { readonly kind: "binary"; readonly digest: string }
  | { readonly kind: "empty" }
  | { readonly kind: "too_large"; readonly limit: number }
  | { readonly kind: "conflicted" }
  | { readonly kind: "failed" };

export interface PatchSource {
  readonly key: string;
  readonly lineage: string;
  readonly paths: readonly string[];
  readonly read: (paths: readonly string[]) => Promise<readonly HostPatch[]>;
}

interface PatchSnapshot {
  readonly key: string | undefined;
  readonly lineage: string | undefined;
  readonly fresh: ReadonlyMap<string, PatchEntry>;
  readonly stale: ReadonlyMap<string, PatchEntry>;
}

type EnsuredPatches =
  | { readonly kind: "read"; readonly entries: ReadonlyMap<string, PatchEntry> }
  | { readonly kind: "superseded" };

const READ_BATCH = 8;

const EMPTY_ENTRIES: ReadonlyMap<string, PatchEntry> = new Map();

const EMPTY_SNAPSHOT: PatchSnapshot = {
  key: undefined,
  lineage: undefined,
  fresh: EMPTY_ENTRIES,
  stale: EMPTY_ENTRIES,
};

const SUPERSEDED: EnsuredPatches = { kind: "superseded" };

const EMPTY: PatchEntry = { kind: "empty" };

const FAILED: PatchEntry = { kind: "failed" };

const CONFLICTED: PatchEntry = { kind: "conflicted" };

function entryFrom(diff: HostPatch, earlier: PatchEntry | undefined, lineage: string): PatchEntry {
  const content = patchContent(diff);

  switch (content.kind) {
    case "binary":
      return { kind: "binary", digest: diff.id };
    case "too_large":
      return { kind: "too_large", limit: content.limit };
    case "conflicted":
      return CONFLICTED;
    case "empty":
      return EMPTY;
    case "text":
      break;
    default: {
      const _exhaustive: never = content;

      return _exhaustive;
    }
  }

  if (earlier?.kind === "ready" && earlier.digest === diff.id) return earlier;

  const status = changedStatus(diff);

  return {
    kind: "ready",
    patch: content.patch,
    digest: diff.id,
    files: parsePatchFiles(content.patch, {
      cacheKeyPrefix: `${lineage}\u0000${diff.id}`,
    }).flatMap((parsed) => parsed.files.map((file) => withStatus(file, status))),
    added: diff.added,
    removed: diff.removed,
  };
}

function withStatus(file: FileDiffMetadata, status: FileStatus): FileDiffMetadata {
  if (status === "added" || status === "untracked") return { ...file, type: "new" };

  return status === "deleted" ? { ...file, type: "deleted" } : file;
}

interface Waiter {
  readonly paths: readonly string[];
  readonly resolve: (answer: EnsuredPatches) => void;
}

/**
 * Reads the patches of a Changes view's files from its source, a few at a time and only as they
 * are needed: files that are mounted, prepared or asked for with `ensure`. A new source with the
 * same lineage keeps the patches already read as stale ones, which show until fresh ones arrive.
 * Reads started for an older source are dropped.
 */
export function createPatchLoader() {
  let source: PatchSource | undefined;
  let snapshot = EMPTY_SNAPSHOT;
  let generation = 0;
  const mounted = new Map<string, number>();
  const pinned = new Set<string>();
  let prepared: readonly string[] = [];
  const waiters = new Set<Waiter>();
  const listeners = listenerSet();
  let reading = false;
  let scheduled = false;
  let unannounced = false;

  const publish = (next: PatchSnapshot): void => {
    snapshot = next;
    unannounced = false;

    listeners.notify();
  };

  const announce = (): void => {
    if (unannounced) publish(snapshot);
  };

  const supersede = (): void => {
    generation += 1;
    pinned.clear();
    const abandoned = [...waiters];
    waiters.clear();

    for (const waiter of abandoned) waiter.resolve(SUPERSEDED);
  };

  const settleWaiters = (): void => {
    for (const waiter of waiters) {
      const entries = new Map<string, PatchEntry>();

      for (const path of waiter.paths) {
        const entry = snapshot.fresh.get(path);

        if (entry !== undefined) entries.set(path, entry);
      }

      if (entries.size < waiter.paths.length) continue;
      waiters.delete(waiter);
      waiter.resolve({ kind: "read", entries });
    }
  };

  const wanted = (paths: Iterable<string>, limit: number): readonly string[] => {
    const batch: string[] = [];

    for (const path of paths) {
      if (snapshot.fresh.has(path)) continue;
      batch.push(path);

      if (batch.length === limit) break;
    }

    return batch;
  };

  const read = async (current: PatchSource, batch: readonly string[]): Promise<void> => {
    const readGeneration = generation;

    const answered = await current.read(batch).then(
      (diffs) => new Map(diffs.map((diff) => [diff.path, diff])),
      () => undefined,
    );

    const entries = new Map<string, PatchEntry>();

    if (generation !== readGeneration) return;

    for (const path of batch) {
      const diff = answered?.get(path);

      entries.set(
        path,
        answered === undefined
          ? FAILED
          : diff === undefined
            ? EMPTY
            : entryFrom(diff, snapshot.stale.get(path), current.lineage),
      );
    }

    const fresh = new Map(snapshot.fresh);
    const stale = new Map(snapshot.stale);

    for (const [path, entry] of entries) {
      fresh.set(path, entry);
      stale.delete(path);
      pinned.delete(path);
    }

    const next = { ...snapshot, fresh, stale };

    if (batch.some((path) => mounted.has(path))) {
      publish(next);

      return;
    }

    snapshot = next;
    unannounced = true;
  };

  const nextBatch = (): readonly string[] => {
    const visible = wanted(
      new Set([...prepared.filter((path) => mounted.has(path)), ...mounted.keys()]),
      READ_BATCH,
    );

    if (visible.length > 0) return visible;
    const pins = wanted(pinned, PATCH_READ_MAX);

    if (pins.length > 0) return pins;

    const unread = wanted(
      prepared.filter((path) => !snapshot.stale.has(path)),
      READ_BATCH,
    );

    return unread.length > 0 ? unread : wanted(prepared, READ_BATCH);
  };

  const pump = async (): Promise<void> => {
    const current = source;

    if (reading || current === undefined) return;
    const batch = nextBatch();

    if (batch.length === 0) {
      announce();

      return;
    }

    reading = true;

    try {
      await read(current, batch);
    } finally {
      reading = false;
    }

    settleWaiters();
    void pump();
  };

  const schedule = (): void => {
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      void pump();
    });
  };

  return {
    getSnapshot: (): PatchSnapshot => snapshot,

    subscribe: listeners.subscribe,

    setSource(next: PatchSource): void {
      const previous = source;
      source = next;
      const reported = new Set(next.paths);

      if (previous?.key === next.key) {
        const kept = (entries: ReadonlyMap<string, PatchEntry>) =>
          [...entries.keys()].every((path) => reported.has(path))
            ? entries
            : new Map([...entries].filter(([path]) => reported.has(path)));

        const fresh = kept(snapshot.fresh);
        const stale = kept(snapshot.stale);

        if (fresh !== snapshot.fresh || stale !== snapshot.stale) {
          publish({ ...snapshot, fresh, stale });
        }

        return;
      }

      supersede();
      const stale = new Map<string, PatchEntry>();

      if (snapshot.lineage === next.lineage) {
        for (const path of reported) {
          const entry = snapshot.fresh.get(path) ?? snapshot.stale.get(path);

          if (entry !== undefined) stale.set(path, entry);
        }
      }

      publish({ key: next.key, lineage: next.lineage, fresh: EMPTY_ENTRIES, stale });
      schedule();
    },

    release(): void {
      source = undefined;
      mounted.clear();
      prepared = [];
      supersede();
      publish(EMPTY_SNAPSHOT);
    },

    prepare(paths: readonly string[]): void {
      prepared = paths;
      schedule();
    },

    mount: (path: string): (() => void) => {
      mounted.set(path, (mounted.get(path) ?? 0) + 1);

      if (snapshot.fresh.get(path)?.kind === "failed") {
        const fresh = new Map(snapshot.fresh);
        fresh.delete(path);
        publish({ ...snapshot, fresh });
      }

      schedule();

      return () => {
        const count = (mounted.get(path) ?? 1) - 1;

        if (count > 0) mounted.set(path, count);
        else mounted.delete(path);
      };
    },

    ensure(paths: readonly string[]): Promise<EnsuredPatches> {
      if (source === undefined) return Promise.resolve(SUPERSEDED);

      return new Promise((resolve) => {
        waiters.add({ paths, resolve });

        for (const path of paths) pinned.add(path);
        settleWaiters();
        schedule();
      });
    },
  };
}
