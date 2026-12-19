import type { Connection } from "@nyte-ai/sdk/connect";
import { ServerError } from "@nyte-ai/sdk/server";
import type { ReviewFile } from "@nyte-ai/sdk/server";
import { createContext, use, useSyncExternalStore } from "react";

/** The agents' changes waiting for review in a folder, as `review.watch` last reported them. */
export interface ReviewSnapshot {
  /** The files under the folder with agents' changes waiting, sorted by path. */
  readonly files: readonly ReviewFile[];
  /** The same files, by their path in the folder. */
  readonly byPath: ReadonlyMap<string, ReviewFile>;
}

/** Where a file opened by Next or Previous puts its caret once it knows its hunks. */
export type ReviewJump = "first" | "last";

/**
 * A window's view of the agents' changes waiting for review in its folder, shared by the editors, the Changes
 * view and the status bar. It also carries Next and Previous across files, as jumps a file's editor takes once it
 * opens.
 */
export interface ReviewFeed {
  /** Calls `listener` whenever the snapshot changes. Returns the function that stops it. */
  readonly subscribe: (listener: () => void) => () => void;
  /** The latest snapshot. It keeps its identity until something changes. */
  readonly get: () => ReviewSnapshot;
  /** Follows `review.watch` until the returned function is called. */
  readonly start: () => () => void;
  /**
   * Keeps the changes waiting in `path`, as of the version last seen. With `base`, it keeps only part of them:
   * `base` is the base held now with the kept hunks applied, and the other hunks still wait. Resolves to
   * `conflict` when the entry changed since, and to `gone` when nothing waits in the file any more.
   */
  readonly keep: (path: string, base?: string) => Promise<"kept" | "conflict" | "gone">;
  /** Keeps every change waiting in the folder. Resolves to how many files had changes waiting. */
  readonly keepAll: () => Promise<number>;
  /** Asks the editor that opens `path` next to go to its first or last hunk. */
  readonly requestJump: (path: string, at: ReviewJump) => void;
  /** Takes the jump asked for `path`, once. */
  readonly takeJump: (path: string) => ReviewJump | undefined;
  /** Calls `listener` whenever a jump is asked for. Returns the function that stops it. */
  readonly subscribeJumps: (listener: () => void) => () => void;
}

const EMPTY: ReviewSnapshot = { files: [], byPath: new Map() };

/** A {@linkcode ReviewFeed} for `folder`. It follows nothing until `start` is called. */
export function createReviewFeed(
  connection: Pick<Connection, "call" | "watch">,
  folder: string,
): ReviewFeed {
  const listeners = new Set<() => void>();
  const jumpListeners = new Set<() => void>();
  const jumps = new Map<string, ReviewJump>();
  let snapshot = EMPTY;
  let session: AbortController | undefined;
  let running = false;

  const publish = (files: readonly ReviewFile[]): void => {
    const byPath = new Map<string, ReviewFile>();
    const kept = files.map((file) => {
      const held = snapshot.byPath.get(file.path);
      const entry = held !== undefined && held.version === file.version ? held : file;

      byPath.set(file.path, entry);

      return entry;
    });

    snapshot = { files: kept, byPath };
    for (const listener of listeners) listener();
  };

  const follow = (): void => {
    session?.abort();
    const stop = new AbortController();

    session = stop;
    void (async () => {
      for await (const view of connection.watch(
        "review.watch",
        { folder },
        { signal: stop.signal },
      )) {
        if (stop.signal.aborted) break;
        publish(view.files);
      }
    })().catch(() => undefined);
  };

  return {
    subscribe(listener) {
      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    },
    get: () => snapshot,
    start() {
      running = true;
      follow();

      return () => {
        running = false;
        session?.abort();
        session = undefined;
      };
    },
    async keep(path, base) {
      const entry = snapshot.byPath.get(path);

      if (entry === undefined) return "gone";
      try {
        const kept = await connection.call("review.keep", {
          folder,
          path,
          version: entry.version,
          ...(base === undefined ? {} : { base }),
        });

        if (snapshot.byPath.get(path)?.version === entry.version) {
          const next =
            kept.version === undefined || base === undefined
              ? undefined
              : { ...entry, base, version: kept.version };

          publish(
            snapshot.files.flatMap((held) =>
              held.path !== path ? [held] : next === undefined ? [] : [next],
            ),
          );
        }

        return "kept";
      } catch (cause: unknown) {
        if (
          cause instanceof ServerError &&
          (cause.code === "conflict" || cause.code === "not_found")
        ) {
          if (running) follow();

          return cause.code === "conflict" ? "conflict" : "gone";
        }
        throw cause;
      }
    },
    async keepAll() {
      const kept = await connection.call("review.keep_all", { folder });

      publish([]);

      return kept.kept;
    },
    requestJump(path, at) {
      jumps.set(path, at);
      for (const listener of jumpListeners) listener();
    },
    takeJump(path) {
      const at = jumps.get(path);

      jumps.delete(path);

      return at;
    },
    subscribeJumps(listener) {
      jumpListeners.add(listener);

      return () => {
        jumpListeners.delete(listener);
      };
    },
  };
}

/** The review feed of the window's folder; absent where nothing reviews, such as a test's editor. */
export const ReviewFeedContext = createContext<ReviewFeed | null>(null);

const NO_FEED = {
  subscribe: () => () => undefined,
  get: () => EMPTY,
};

/** The window's review snapshot, which re-renders on each change. It is empty where no feed is provided. */
export function useReviewSnapshot(): ReviewSnapshot {
  const feed = use(ReviewFeedContext) ?? NO_FEED;

  return useSyncExternalStore(feed.subscribe, feed.get);
}
