import type { Connection } from "@nyte-ai/sdk/connect";
import type {
  ChatsRunView,
  IdChat,
  IdRun,
  Result,
  WorkspaceChange,
  WorkspaceChanged,
  WorkspaceCommit,
} from "@nyte-ai/sdk/server";
import { pullRequestPushBlocker } from "@nyte-ai/sdk/view";
import type { GitComparison } from "@nyte-ai/sdk/view";
import { useEffect, useState, useSyncExternalStore } from "react";
import { useConnectionState, useGitFeed } from "@nyte-ai/sdk/react";
import { listenerSet } from "../lib/listener-set.ts";

export type GitStatus = WorkspaceChange;

const refreshes = new Map<string, number>();

const refreshListeners = listenerSet();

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
  readonly lineage: string | undefined;
  readonly data: T | undefined;
  readonly error: Error | null;
  readonly settled: boolean;
}

/** What was read last stays while a new key is read, unless the key is of another lineage. */
export function useRead<T>(
  key: string | undefined,
  load: () => Promise<T>,
  lineage?: string,
): Read<T> {
  const [state, setState] = useState<KeyedRead<T>>({
    key: undefined,
    lineage: undefined,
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
        if (current) setState({ key, lineage, data, error: null, settled: true });
      },
      (cause: unknown) => {
        if (current) {
          setState((previous) => ({
            key,
            lineage,
            data: previous.lineage === lineage ? previous.data : undefined,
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
  const data = key === undefined || state.lineage !== lineage ? undefined : state.data;

  return {
    data,
    isLoading: key !== undefined && !settled && data === undefined,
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
): { readonly data: GitStatus | undefined; readonly error: string | undefined } {
  const feed = useGitFeed(connection, enabled ? folder : undefined, useRefreshCount(folder));

  return {
    data: feed.status === "ready" ? feed.data : undefined,
    error: feed.status === "error" ? feed.message : undefined,
  };
}

/** What the whole chat changed. `runs` is every run on its path, however few of them are loaded. */
export interface ChatChanges {
  readonly runs: readonly IdRun[] | undefined;
  readonly comparison: GitComparison | undefined;
  readonly isLoading: boolean;
  readonly error: Error | null;
}

const NO_CHAT_CHANGES: ChatChanges = {
  runs: undefined,
  comparison: undefined,
  isLoading: false,
  error: null,
};

export function useChatChanges(
  connection: Connection,
  chat: IdChat | undefined,
  loaded: readonly ChatsRunView[] | undefined,
  enabled: boolean,
): ChatChanges {
  const supported = useConnectionState(connection, () => connection.supports("chats.changes"));
  const latest = loaded
    ?.toSorted((left, right) => left.created_at.localeCompare(right.created_at))
    .at(-1);

  const key =
    !enabled || !supported || chat === undefined || latest === undefined
      ? undefined
      : [chat, String(loaded?.length), latest.id, latest.status ?? "", latest.ended_at ?? ""].join(
          "\u0000",
        );

  const { data, error } = useRead(key, async () => {
    if (chat === undefined) throw new Error("No chat to read");

    return { chat, changes: await connection.call("chats.changes", { chat }) };
  });

  if (key === undefined) return NO_CHAT_CHANGES;
  const changes = data?.chat === chat ? data?.changes : undefined;

  if (changes === undefined) return { ...NO_CHAT_CHANGES, isLoading: error === null, error };
  const { before, after } = changes;

  return {
    runs: changes.runs,
    comparison:
      before === undefined || after === undefined ? undefined : { old: before, new: after },
    isLoading: false,
    error: null,
  };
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

  const lineage =
    folder === undefined || comparison === undefined
      ? undefined
      : [folder, comparison.old, comparison.new, ignoreWhitespace ? "w" : ""].join("\u0000");

  const key =
    !enabled || connection === undefined || lineage === undefined
      ? undefined
      : [lineage, revision ?? "", String(refresh)].join("\u0000");

  return useRead(
    key,
    async () =>
      connected(connection).call("git.changes", {
        folder: folder ?? "",
        old: comparison?.old ?? "",
        new: comparison?.new ?? "",
        ignore_whitespace: ignoreWhitespace,
      }),
    lineage,
  );
}

function useRefs(
  connection: Connection | undefined,
  folder: string | undefined,
  ...what: readonly string[]
): Result<"git.refs"> | undefined {
  const key =
    connection === undefined || folder === undefined ? undefined : [folder, ...what].join("\u0000");

  const { data } = useRead(key, async () => ({
    folder,
    refs: await connected(connection).call("git.refs", { folder: folder ?? "" }),
  }));

  return data?.folder === folder ? data?.refs : undefined;
}

export function useDefaultBranch(
  connection: Connection | undefined,
  folder: string | undefined,
  branch: string | undefined,
  enabled: boolean,
): string | undefined {
  return useRefs(enabled ? connection : undefined, folder, branch ?? "")?.default;
}

/** Why the branch can't be pushed for a pull request into `remote`. */
export function usePullRequestPushBlocker(
  connection: Connection | undefined,
  folder: string | undefined,
  branch: string,
  remote: string | undefined,
): string | undefined {
  const refs = useRefs(connection, folder, branch, String(useRefreshCount(folder)));

  return refs === undefined ? undefined : pullRequestPushBlocker(refs, remote);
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
