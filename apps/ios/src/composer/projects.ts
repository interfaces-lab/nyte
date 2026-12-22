import { useMMKVString } from "react-native-mmkv";
import type { ChatsRow, WorkspacesWorkspace } from "@nyte-ai/sdk/server";
import { findWorkspace, parseTimestampMs } from "@nyte-ai/sdk/view";
import { useHost } from "../computers/host-context.tsx";
import { useServerFeeds } from "../inbox/server-feeds.tsx";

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
    const project = findWorkspace(row.project ?? row.folder, available);
    const at = parseTimestampMs(row.updated_at);

    if (project !== undefined && (newest === undefined || at > newest.at)) {
      newest = { project, at };
    }
  }

  return newest?.project;
}

/** A folder's name: the one the owner gave it, else the last part of its path. */
export function projectName(project: WorkspacesWorkspace): string {
  return project.name.trim() || folderLabel(project.path).name;
}

/** Split a local folder label from its location without repeating the basename. */
export function folderLabel(path: string) {
  const parts = path.replaceAll("\\", "/").split("/").filter(Boolean);
  const name = parts.pop() ?? path;
  if (parts.length === 0) {
    return { name, location: path.startsWith("/") && name !== "/" ? "/" : undefined };
  }

  const home =
    path.startsWith("/") && (parts[0] === "Users" || parts[0] === "home") && parts.length > 1;
  const location = home ? ["~", ...parts.slice(2)] : parts;
  if (location.length > 3) return { name, location: `…/${location.slice(-2).join("/")}` };
  const prefix = !home && path.startsWith("/") ? "/" : "";
  return { name, location: prefix + location.join("/") };
}
