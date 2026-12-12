import type { Connection } from "@nyte-ai/sdk/connect";
import type {
  Result,
  WorkspaceChange,
  WorkspaceChanged,
  WorkspaceCommit,
  WorkspaceFile,
} from "@nyte-ai/sdk/server";
import { useEffect, useState, useSyncExternalStore } from "react";
import { useGitFeed } from "../feeds/use-feed.ts";
import { listenerSet } from "../lib/listener-set.ts";

/** How a file differs, in the words `git.watch`, `git.status` and `git.changes` use. */
export type FileStatus = "added" | "deleted" | "modified" | "renamed" | "untracked" | "conflicted";

/** A file's line counts as a row shows them; the old SDK's `LineStat`. */
export type LineStat =
  | { readonly kind: "text"; readonly added: number; readonly removed: number }
  | { readonly kind: "binary" }
  | { readonly kind: "unknown" };

/** The two states a Changes scope compares, as `git.changes`, `git.patches` and `git.file` take them. */
export interface GitComparison {
  readonly old: string;
  readonly new: string;
}

/** A folder's repository as `git.watch` sends it: the old SDK's `GitStatus`. */
export type GitStatus = WorkspaceChange;

/** What a commit with no parent is compared against. */
export const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

const STATUSES: readonly FileStatus[] = [
  "added",
  "deleted",
  "modified",
  "renamed",
  "untracked",
  "conflicted",
];

/** A status word as the rows know it; one a newer server sends reads as modified. */
export function fileStatus(status: string): FileStatus {
  return STATUSES.find((known) => known === status) ?? "modified";
}

/** A changed file's status from `git.changes`, which calls an untracked file added. */
export function changedStatus(change: Pick<WorkspaceChanged, "status" | "untracked">): FileStatus {
  return change.untracked === true ? "untracked" : fileStatus(change.status);
}

export function changedStat(change: WorkspaceChanged): LineStat {
  if (change.binary === true) return { kind: "binary" };

  if (change.status === "conflicted" || change.limit !== undefined) return { kind: "unknown" };

  return { kind: "text", added: change.added, removed: change.removed };
}

/** Whether some of a file's changes are in the index, which `git.watch` says in its index part. */
export function hasStagedChanges(file: WorkspaceFile): boolean {
  return file.index !== undefined && file.index !== "";
}

const refreshes = new Map<string, number>();

const refreshListeners = listenerSet();

/** Reads a folder's changes again, the old `refreshVcs`: every read keyed on the folder starts over. */
export function refreshVcs(folder: string | undefined): void {
  if (folder === undefined) return;
  refreshes.set(folder, (refreshes.get(folder) ?? 0) + 1);
  refreshListeners.notify();
}

export function useRefreshCount(folder: string | undefined): number {
  const read = (): number => (folder === undefined ? 0 : (refreshes.get(folder) ?? 0));

  return useSyncExternalStore(refreshListeners.subscribe, read, read);
}

export interface Read<T> {
  readonly data: T | undefined;
  readonly isLoading: boolean;
  readonly isError: boolean;
  readonly error: Error | null;
  readonly isPending: boolean;
}

interface KeyedRead<T> {
  readonly key: string | undefined;
  readonly data: T | undefined;
  readonly error: Error | null;
  readonly settled: boolean;
}

export function useRead<T>(key: string | undefined, load: () => Promise<T>): Read<T> {
  const [state, setState] = useState<KeyedRead<T>>({
    key: undefined,
    data: undefined,
    error: null,
    settled: false,
  });

  // oxlint-disable-next-line nyte-code/no-direct-effect -- Reads the server once per key; the key names everything the read depends on.
  useEffect(() => {
    if (key === undefined) return undefined;
    let current = true;
    void load().then(
      (data) => {
        if (current) setState({ key, data, error: null, settled: true });
      },
      (cause: unknown) => {
        if (current) {
          setState((previous) => ({
            key,
            data: previous.data,
            error: cause instanceof Error ? cause : new Error(String(cause)),
            settled: true,
          }));
        }
      },
    );

    return () => {
      current = false;
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- The key carries the read's identity.
  }, [key]);

  const settled = key !== undefined && state.key === key && state.settled;

  return {
    data: key === undefined ? undefined : state.data,
    isLoading: key !== undefined && !settled && state.data === undefined,
    isPending: key !== undefined && !settled,
    isError: settled && state.error !== null,
    error: settled ? state.error : null,
  };
}

function connected(connection: Connection | undefined): Connection {
  if (connection === undefined) throw new Error("Not connected to a server");

  return connection;
}

export function useVcsSnapshot(
  connection: Connection,
  folder: string | undefined,
  enabled: boolean,
): { readonly data: GitStatus | undefined } {
  const feed = useGitFeed(connection, enabled ? folder : undefined);

  return { data: feed.status === "ready" ? feed.data : undefined };
}

export function useVcsChanges(
  connection: Connection | undefined,
  folder: string | undefined,
  comparison: GitComparison | undefined,
  ignoreWhitespace: boolean,
  revision: string | undefined,
  enabled: boolean,
): Read<Result<"git.changes">> {
  const refresh = useRefreshCount(folder);

  const key =
    !enabled || connection === undefined || folder === undefined || comparison === undefined
      ? undefined
      : [
          folder,
          comparison.old,
          comparison.new,
          ignoreWhitespace ? "w" : "",
          revision ?? "",
          String(refresh),
        ].join("\u0000");

  return useRead(key, async () =>
    connected(connection).call("git.changes", {
      folder: folder ?? "",
      old: comparison?.old ?? "",
      new: comparison?.new ?? "",
      ignore_whitespace: ignoreWhitespace,
    }),
  );
}

export interface LogPage {
  readonly items: readonly WorkspaceCommit[];
  readonly next: number | null;
}

export function useVcsLog(
  connection: Connection | undefined,
  folder: string | undefined,
  input: { readonly limit: number; readonly skip: number },
  head: string | undefined,
  enabled: boolean,
): Read<LogPage> {
  const key =
    !enabled || connection === undefined || folder === undefined || head === undefined
      ? undefined
      : [folder, head, String(input.limit), String(input.skip)].join("\u0000");

  return useRead(key, async () => {
    const answer = await connected(connection).call("git.log", {
      folder: folder ?? "",
      skip: input.skip,
      limit: input.limit,
    });

    return {
      items: answer.commits,
      next: answer.more ? input.skip + answer.commits.length : null,
    };
  });
}

export async function readGitPatches(
  connection: Connection,
  folder: string,
  comparison: GitComparison,
  paths: readonly string[],
  ignoreWhitespace: boolean,
): Promise<readonly WorkspaceChanged[]> {
  const answer = await connection.call("git.patches", {
    folder,
    old: comparison.old,
    new: comparison.new,
    paths: [...paths],
    ignore_whitespace: ignoreWhitespace,
  });

  return answer.patches;
}

/** Every dirty path of the folder's repository, past the 500 `git.watch` sends. */
export async function dirtyPaths(connection: Connection, folder: string): Promise<string[]> {
  const status = await connection.call("git.status", { folder });

  return status.files.flatMap((file) =>
    file.from === undefined ? [file.path] : [file.path, file.from],
  );
}
