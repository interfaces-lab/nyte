import { useMMKVString } from "react-native-mmkv";
import type { ChatsRow, WorkspacesWorkspace } from "@nyte-ai/sdk/server";
import { findWorkspace, parseTimestampMs } from "@nyte-ai/sdk/view";
import { useHost } from "../computers/host-context.tsx";
import { useServerFeeds } from "../inbox/server-feeds.tsx";
import { folderLabel } from "./project-workspaces.ts";

/** The host store key of the folder New Agent starts in. */
export const PROJECT_KEY = "project";

/**
 * The server's folders, from `workspaces.watch`. `available` holds the ones still on disk, and
 * `chosen` the one New Agent starts in: the person's choice, else the folder of the newest chat,
 * else the first one.
 */
export type Projects =
  | { readonly kind: "loading" }
  | { readonly kind: "failed"; readonly message: string }
  | {
      readonly kind: "ready";
      readonly all: readonly WorkspacesWorkspace[];
      readonly available: readonly WorkspacesWorkspace[];
      readonly chosen: WorkspacesWorkspace | undefined;
      readonly choose: (id: string) => void;
    };

export function useProjects(): Projects {
  const { store } = useHost();
  const { workspaces, chats } = useServerFeeds();
  const [chosenId, setChosenId] = useMMKVString(PROJECT_KEY, store.data);

  if (workspaces.status === "error") return { kind: "failed", message: workspaces.message };

  if (workspaces.status !== "ready") return { kind: "loading" };
  const all = workspaces.data.workspaces;
  const available = all.filter((project) => project.exists);

  return {
    kind: "ready",
    all,
    available,
    chosen:
      available.find((project) => project.id === chosenId) ??
      newestChatProject(available, chats.status === "ready" ? chats.data.chats : []) ??
      available[0],
    choose: setChosenId,
  };
}

function newestChatProject(
  available: readonly WorkspacesWorkspace[],
  rows: readonly ChatsRow[],
): WorkspacesWorkspace | undefined {
  let newest: { project: WorkspacesWorkspace; at: number } | undefined;

  for (const row of rows) {
    const project = findWorkspace(row.folder, available);
    const at = parseTimestampMs(row.updated_at);

    if (project !== undefined && (newest === undefined || at > newest.at)) {
      newest = { project, at };
    }
  }

  return newest?.project;
}

/** Where a folder lives on the server's machine. */
export function projectPath(project: WorkspacesWorkspace): string {
  return project.path;
}

/** A folder's name: the one the owner gave it, else the last part of its path. */
export function projectName(project: WorkspacesWorkspace): string {
  return project.name.trim() || folderLabel(project.path).name;
}
