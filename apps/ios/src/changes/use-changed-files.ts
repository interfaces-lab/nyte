import { useQuery } from "@tanstack/react-query";
import type { UseQueryResult } from "@tanstack/react-query";
import { SdkError } from "@nyte-ai/sdk";
import type { SessionId, WorkspaceId } from "@nyte-ai/sdk";
import { describeHostError } from "../computers/connection.ts";
import { useHost, useHostStatus } from "../computers/host-context.tsx";
import { hostUnavailableReason } from "../computers/host-status.ts";
import { useChatRow } from "../chat/use-chat-row.ts";
import { useChatView } from "../chat/use-chat-view.ts";
import { useSend } from "../chat/use-send.ts";
import { agentFiles } from "./diff-lines.ts";
import type { FileGroup } from "./diff-lines.ts";
import { useMergeAction } from "./merge-request.ts";
import type { MergeAction } from "./merge-request.ts";
import { loadRunPatches } from "./run-patches.ts";
import { changingRuns } from "./turn-changes.ts";
import { loadAllChanges, loadChatFiles } from "./worktree-changes.ts";

/** Where Changed Files reads: the agent's own edits, those files on the Mac now, or every change on the Mac. */
export type ChangesSource = "agent" | "mac" | "all";

/** What the list shows. `files` carries `updated` when it is a copy kept while the host is out of reach. */
export type ChangesView =
  | { readonly kind: "loading" }
  | { readonly kind: "failed"; readonly message: string; readonly retry: () => void }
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
  readonly workspace: WorkspaceId | undefined;
  readonly merge: MergeAction;
}

/** Changed Files for one chat: the chosen source's view, the chat's folder and its Ask to Merge. */
export function useChangedFiles(sessionId: SessionId, source: ChangesSource): ChangedFiles {
  const { client, host, store, newerHost } = useHost();
  const chat = useChatView(sessionId, undefined);
  const head = chat.view;
  const refusal = hostUnavailableReason(useHostStatus(chat.fresh).status, host.name);
  const workspace = useChatRow(sessionId).row?.workspace;
  const chatSend = useSend({ session: sessionId, head: undefined, chat, workspace });

  const merge = useMergeAction({
    sessionId,
    view: head,
    host: host.name,
    send: (text) => chatSend.send(text),
  });

  const runs = head === undefined ? [] : changingRuns(head);
  const chatPaths = (head?.changes ?? []).map((change) => change.path);

  const agent = useQuery({
    queryKey: ["run-patches", sessionId, runs, workspace, refusal === undefined],
    enabled: source === "agent" && workspace !== undefined && runs.length > 0,
    networkMode: "always",
    queryFn: async () => {
      const files = agentFiles(
        await loadRunPatches({
          client,
          storage: store.records,
          workspace: workspace ?? missingWorkspace(),
          runs,
          refusal,
        }),
      );

      return files.length === 0 ? [] : [{ title: undefined, files }];
    },
  });

  const onMac = useQuery({
    queryKey: ["chat-files", sessionId, chatPaths],
    enabled: source === "mac" && refusal === undefined && workspace !== undefined,
    queryFn: () => loadChatFiles(client, workspace ?? missingWorkspace(), chatPaths),
  });

  const all = useQuery({
    queryKey: ["all-changes", sessionId],
    enabled: source === "all" && refusal === undefined && workspace !== undefined,
    queryFn: () => loadAllChanges(client, workspace ?? missingWorkspace()),
  });

  const redial = () => client.retry();

  const unreachableView = (): ChangesView | undefined => {
    const loadError =
      chat.loadError === undefined ? undefined : describeHostError(chat.loadError, newerHost);
    const message = loadError ?? refusal;

    return message === undefined ? undefined : { kind: "failed", message, retry: redial };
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
        updated: worktree && refusal !== undefined ? updatedLabel(query.dataUpdatedAt) : undefined,
        refresh: query.refetch,
      };
    }

    if (refusal !== undefined) return { kind: "failed", message: refusal, retry: redial };

    if (query.status === "error") {
      return {
        kind: "failed",
        message: describeError(query.error, newerHost),
        retry: () => void query.refetch(),
      };
    }

    return LOADING;
  };

  const view = ((): ChangesView => {
    switch (source) {
      case "agent":
        if (head === undefined || workspace === undefined) return unreachableView() ?? LOADING;

        return runs.length === 0 ? AGENT_EMPTY : fromQuery(agent, AGENT_EMPTY, false);
      case "mac":
        if (head === undefined) return unreachableView() ?? LOADING;

        return chatPaths.length === 0 ? AGENT_EMPTY : fromQuery(onMac, macEmpty(host.name), true);
      case "all":
        return fromQuery(all, allEmpty(host.name), true);
      default: {
        const exhaustive: never = source;

        return exhaustive;
      }
    }
  })();

  return { view, host: host.name, workspace, merge };
}

const LOADING: ChangesView = { kind: "loading" };

const AGENT_EMPTY: ChangesView = {
  kind: "empty",
  description: "The agent hasn\u2019t changed any files in this chat.",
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

function describeError(cause: unknown, newerHost: boolean): string {
  return cause instanceof Error && !(cause instanceof SdkError)
    ? cause.message
    : describeHostError(cause, newerHost);
}

function missingWorkspace(): never {
  throw new Error("This chat\u2019s folder isn\u2019t known yet.");
}
