import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { UseQueryResult } from "@tanstack/react-query";
import type { Connection } from "@nyte-ai/sdk/connect";
import { useGitFeed, useTurnsFeed } from "@nyte-ai/sdk/react";
import type { ChatsRunView, IdChat, WorkspaceChange } from "@nyte-ai/sdk/server";
import { runComparison, tidyPath } from "@nyte-ai/sdk/view";
import type { GitComparison } from "@nyte-ai/sdk/view";
import { describeError } from "../computers/connection.ts";
import { useHost, useHostStatus } from "../computers/host-context.tsx";
import { hostUnavailableReason } from "../computers/host-status.ts";
import { useServerFeeds } from "../inbox/server-feeds.tsx";
import type { ChangesScope } from "./changes-scope.ts";
import { agentFiles } from "./diff-lines.ts";
import type { FileGroup } from "./diff-lines.ts";
import { loadEditFile } from "./edit-diff.ts";
import { useMergeAction } from "./merge-request.ts";
import type { MergeAction } from "./merge-request.ts";
import { loadRunPatches } from "./run-patches.ts";
import { loadAllChanges, loadChatFiles } from "./worktree-changes.ts";

/** Where Changed Files reads: the agent's own edits, those files on the Mac now, or every change on the Mac. */
export type ChangesSource = "agent" | "mac" | "all";

/** What the list shows. `files` carries `updated` when it is a copy kept while the host is out of reach. */
export type ChangesView =
  | { readonly kind: "loading" }
  | { readonly kind: "failed"; readonly message: string; readonly retry?: () => void }
  | { readonly kind: "empty"; readonly description: string }
  | {
      readonly kind: "files";
      readonly groups: readonly FileGroup[];
      readonly updated: string | undefined;
      readonly refresh: () => Promise<unknown>;
    };

export interface ChangedFiles {
  readonly view: ChangesView;
  readonly host: string;
  readonly connection: Connection;
  /** The chat's folder on the server's disk, once the server says which. */
  readonly folder: string | undefined;
  /** The folder's repository as `git.watch` last sent it. */
  readonly git: WorkspaceChange | undefined;
  /** Why the server can't act now, or undefined while it can. */
  readonly away: string | undefined;
  readonly merge: MergeAction;
}

/**
 * Changed Files for one chat: the agent's edits in `scope` from the runs' snapshots or the edit's
 * blobs, those files on the Mac now, or the folder's every uncommitted change, which `git.watch`
 * keeps current. The chat's folder and Ask to Merge come with it.
 */
export function useChangedFiles(
  chat: IdChat,
  scope: ChangesScope,
  source: ChangesSource,
): ChangedFiles {
  const { connection, host, store } = useHost();
  const feeds = useServerFeeds();
  const turns = useTurnsFeed(connection, chat);
  const snapshot = turns.status === "ready" ? turns.data : undefined;
  const status = useHostStatus(snapshot !== undefined && feeds.awaySince === undefined);
  const away = hostUnavailableReason(status.status, host.name);
  const folder = snapshot?.chat.folder ?? listedFolder(feeds, chat);
  const git = useLastGit(connection, folder);
  const repository = git?.repository;
  const runs = snapshot?.runs;
  const comparisons = agentComparisons(scope, runs ?? []);
  const merge = useMergeAction({ connection, chat, runs, host: host.name });

  const agent = useQuery({
    queryKey: ["agent-changes", folder, scope, comparisons],
    enabled:
      source !== "all" &&
      folder !== undefined &&
      (scope.kind === "edit" ? git !== undefined : comparisons.length > 0),
    networkMode: "always",
    queryFn: async (): Promise<FileGroup[]> => {
      const place = folder ?? missingFolder();

      if (scope.kind === "edit") {
        const file = await loadEditFile({
          connection,
          folder: place,
          path: tidyPath(scope.path, repository?.root ?? place),
          old: scope.old,
          new: scope.new,
        });

        return [{ title: undefined, files: [file] }];
      }

      const files = agentFiles(
        await loadRunPatches({
          connection,
          storage: store.records,
          folder: place,
          comparisons,
          refusal: away,
        }),
      );

      return files.length === 0 ? [] : [{ title: undefined, files }];
    },
  });

  const agentPaths = [
    ...new Set((agent.data ?? []).flatMap((group) => group.files.map((file) => file.path))),
  ];

  const onMac = useQuery({
    queryKey: ["chat-files", folder, git?.cursor, agentPaths],
    enabled:
      source === "mac" &&
      away === undefined &&
      folder !== undefined &&
      repository !== undefined &&
      agentPaths.length > 0,
    placeholderData: keepPreviousData,
    queryFn: () =>
      loadChatFiles({
        connection,
        folder: folder ?? missingFolder(),
        snapshot: git ?? missingRepository(),
        paths: agentPaths,
      }),
  });

  const all = useQuery({
    queryKey: ["all-changes", folder, git?.cursor],
    enabled:
      source === "all" && away === undefined && folder !== undefined && repository !== undefined,
    placeholderData: keepPreviousData,
    queryFn: () =>
      loadAllChanges({
        connection,
        folder: folder ?? missingFolder(),
        snapshot: git ?? missingRepository(),
      }),
  });

  const unreachable = (): ChangesView | undefined => {
    const message = (turns.status === "error" ? turns.message : undefined) ?? away;

    return message === undefined ? undefined : { kind: "failed", message };
  };

  const fromQuery = (
    query: UseQueryResult<FileGroup[]>,
    empty: ChangesView,
    worktree: boolean,
  ): ChangesView => {
    if (query.data !== undefined) {
      if (query.data.length === 0) return empty;

      return {
        kind: "files",
        groups: query.data,
        updated: worktree && away !== undefined ? updatedLabel(query.dataUpdatedAt) : undefined,
        refresh: query.refetch,
      };
    }

    if (away !== undefined) return { kind: "failed", message: away };

    if (query.status === "error") {
      return {
        kind: "failed",
        message: describeError(query.error),
        retry: () => void query.refetch(),
      };
    }

    return LOADING;
  };

  const notRepository = git !== undefined && repository === undefined;

  const agentView = (): ChangesView => {
    if (scope.kind !== "edit" && snapshot === undefined) return unreachable() ?? LOADING;

    if (scope.kind === "edit" && notRepository) return NOT_REPOSITORY;

    if (scope.kind !== "edit" && comparisons.length === 0) return AGENT_EMPTY;

    return fromQuery(agent, AGENT_EMPTY, false);
  };

  const view = ((): ChangesView => {
    switch (source) {
      case "agent":
        return agentView();
      case "mac": {
        const edits = agentView();

        if (edits.kind !== "files") return edits;

        return notRepository ? NOT_REPOSITORY : fromQuery(onMac, macEmpty(host.name), true);
      }
      case "all":
        if (folder === undefined) return unreachable() ?? LOADING;

        return notRepository ? NOT_REPOSITORY : fromQuery(all, allEmpty(host.name), true);
      default: {
        const exhaustive: never = source;

        return exhaustive;
      }
    }
  })();

  return { view, host: host.name, connection, folder, git, away, merge };
}

function useLastGit(
  connection: Connection,
  folder: string | undefined,
): WorkspaceChange | undefined {
  const feed = useGitFeed(connection, folder);
  const [last, setLast] = useState<{ folder: string; git: WorkspaceChange }>();
  const sent = feed.status === "ready" ? feed.data : undefined;

  if (folder !== undefined && sent !== undefined && sent !== last?.git) {
    setLast({ folder, git: sent });
  }

  return sent ?? (last?.folder === folder ? last?.git : undefined);
}

function agentComparisons(
  scope: ChangesScope,
  runs: readonly ChatsRunView[],
): readonly GitComparison[] {
  switch (scope.kind) {
    case "chat":
      return runs
        .filter((run) => (run.changes?.files.length ?? 0) > 0)
        .toSorted((left, right) => left.created_at.localeCompare(right.created_at))
        .flatMap((run) => {
          const comparison = runComparison(run);

          return comparison === undefined ? [] : [comparison];
        });
    case "turn":
      return [scope.comparison];
    case "edit":
      return [];
    default: {
      const exhaustive: never = scope;

      return exhaustive;
    }
  }
}

function listedFolder(feeds: ReturnType<typeof useServerFeeds>, chat: IdChat): string | undefined {
  if (feeds.chats.status !== "ready") return undefined;
  const { pinned = [], chats } = feeds.chats.data;

  return [...pinned, ...chats].find((row) => row.id === chat)?.folder;
}

const LOADING: ChangesView = { kind: "loading" };

const AGENT_EMPTY: ChangesView = {
  kind: "empty",
  description: "The agent hasn\u2019t changed any files in this chat.",
};

const NOT_REPOSITORY: ChangesView = {
  kind: "empty",
  description:
    "This chat\u2019s folder isn\u2019t a Git repository, so its changes aren\u2019t kept.",
};

function macEmpty(host: string): ChangesView {
  return {
    kind: "empty",
    description: `These files have no changes on ${host} now. They may have been committed or undone.`,
  };
}

function allEmpty(host: string): ChangesView {
  return { kind: "empty", description: `Nothing has changed on ${host} since the last commit.` };
}

function updatedLabel(at: number): string {
  return `Updated ${new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`;
}

function missingFolder(): never {
  throw new Error("This chat\u2019s folder isn\u2019t known yet.");
}

function missingRepository(): never {
  throw new Error("This chat\u2019s folder isn\u2019t a Git repository.");
}
