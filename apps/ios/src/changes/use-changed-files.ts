import { useState } from "react";
import { keepPreviousData, useQueries, useQuery } from "@tanstack/react-query";
import type { UseQueryResult } from "@tanstack/react-query";
import type { Connection } from "@nyte-ai/sdk/connect";
import { useFamilyRows, useGitFeed, useTurnsFeed } from "@nyte-ai/sdk/react";
import type { ChatsRunView, IdChat, WorkspaceChange } from "@nyte-ai/sdk/server";
import {
  chatsWithJobs,
  runComparison,
  runIsActive,
  tidyPath,
  withoutCommands,
} from "@nyte-ai/sdk/view";
import type { GitComparison } from "@nyte-ai/sdk/view";
import { useHost, useHostUnavailable } from "../computers/host-context.tsx";
import { useServerFeeds } from "../inbox/server-feeds.tsx";
import type { ChangesScope } from "./changes-scope.ts";
import { LOADING, missingReads, queryFailed, withMissing } from "./changes-view.ts";
import type { ChangesView, MissingChanges } from "./changes-view.ts";
import { agentFiles } from "./diff-lines.ts";
import type { FileGroup } from "./diff-lines.ts";
import { loadEditFile } from "./edit-diff.ts";
import { useMergeAction } from "./merge-request.ts";
import type { MergeAction } from "./merge-request.ts";
import { loadRunPatches } from "./run-patches.ts";
import { loadAllChanges, loadChatFiles } from "./worktree-changes.ts";

export type ChangesSource = "agent" | "mac" | "all";

export interface ChangedFiles {
  readonly view: ChangesView;
  readonly host: string;
  readonly connection: Connection;
  readonly folder: string | undefined;
  readonly git: WorkspaceChange | undefined;
  readonly away: string | undefined;
  readonly merge: MergeAction;
}

export function useChangedFiles(
  chat: IdChat,
  scope: ChangesScope,
  source: ChangesSource,
): ChangedFiles {
  const { connection, host, store } = useHost();
  const feeds = useServerFeeds();
  const turns = useTurnsFeed(connection, chat, 0, { brief: true });
  const snapshot = turns.status === "ready" ? turns.data : undefined;
  const away = useHostUnavailable();
  const folder = snapshot?.chat.folder ?? listedFolder(feeds, chat);
  const git = useLastGit(connection, folder);
  const repository = git?.repository;
  const below = useSubagentRuns(connection, chat, scope);
  const runs = [...(snapshot?.runs ?? []), ...below.runs];
  const compared = agentComparisons(scope, runs);
  const records = feeds.activity.status === "ready" ? feeds.activity.data.records : [];
  const merge = useMergeAction({
    connection,
    chat,
    runs,
    working: below.working || chatsWithJobs(withoutCommands(records)).has(chat),
    host: host.name,
  });

  const agent = useQuery({
    queryKey: ["agent-changes", folder, scope, compared],
    enabled:
      source !== "all" &&
      folder !== undefined &&
      (scope.kind === "edit" ? git !== undefined : compared.length > 0),
    networkMode: "always",
    placeholderData: keepPreviousData,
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

      const patches = await loadRunPatches({
        connection,
        storage: store.records,
        folder: place,
        comparisons: compared.map(({ comparison }) => comparison),
        refusal: away,
      });
      const files = agentFiles(
        compared.map(({ run }, index) => ({ run, entries: patches[index] ?? [] })),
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

  const unreachable = (): MissingChanges | undefined => {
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

    if (query.status === "error") return queryFailed(query);

    return LOADING;
  };

  const notRepository = git !== undefined && repository === undefined;

  const missingRuns = (): MissingChanges | undefined => {
    if (scope.kind !== "chat") return undefined;

    const missing = missingReads(below.reads);
    const waitsForList = compared.length === 0 && !below.listed;

    if (missing === undefined && !waitsForList) return undefined;

    return missing?.kind === "failed" ? missing : (unreachable() ?? LOADING);
  };

  const agentView = (): ChangesView => {
    if (scope.kind !== "edit" && snapshot === undefined) return unreachable() ?? LOADING;

    if (scope.kind === "edit" && notRepository) return NOT_REPOSITORY;

    if (scope.kind !== "edit" && compared.length === 0) return missingRuns() ?? AGENT_EMPTY;

    return withMissing(fromQuery(agent, AGENT_EMPTY, false), missingRuns());
  };

  const view = ((): ChangesView => {
    switch (source) {
      case "agent":
        return agentView();
      case "mac": {
        const edits = agentView();

        if (edits.kind !== "files") return edits;

        return notRepository
          ? NOT_REPOSITORY
          : withMissing(fromQuery(onMac, macEmpty(host.name), true), edits.missing);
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

function useSubagentRuns(connection: Connection, chat: IdChat, scope: ChangesScope) {
  const [list] = useState(
    () => async (parent: IdChat) => (await connection.call("chats.list", { parent })).chats,
  );
  const family = useFamilyRows(useServerFeeds().listed, chat, list);
  const subagents = family.rows.filter((row) => row.side !== true);
  const reads = useQueries({
    queries: (scope.kind === "chat" ? subagents : []).map(
      ({ id, status, started_at, updated_at }) => ({
        queryKey: ["subagent-runs", id, status, started_at ?? updated_at],
        queryFn: () => connection.call("chats.read", { chat: id, brief: true }),
        staleTime: Infinity,
      }),
    ),
  });

  return {
    runs: reads.flatMap((read) => read.data?.runs ?? []),
    reads,
    listed: family.listed,
    working: subagents.some((row) => runIsActive(row)),
  };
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

interface RunComparison {
  readonly run: string;
  readonly comparison: GitComparison;
}

function agentComparisons(
  scope: ChangesScope,
  runs: readonly ChatsRunView[],
): readonly RunComparison[] {
  switch (scope.kind) {
    case "chat":
      return runs
        .filter((run) => (run.changes?.files.length ?? 0) > 0)
        .toSorted((left, right) => left.created_at.localeCompare(right.created_at))
        .flatMap((run) => {
          const comparison = runComparison(run);

          return comparison === undefined ? [] : [{ run: run.id, comparison }];
        });
    case "turn":
      return [{ run: scope.kind, comparison: scope.comparison }];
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

const AGENT_EMPTY: ChangesView = {
  kind: "empty",
  description: "The agent and its subagents haven\u2019t changed any files in this chat.",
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
