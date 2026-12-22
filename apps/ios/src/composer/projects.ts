import { useMMKVString } from "react-native-mmkv";
import type { FeedState } from "@nyte-ai/sdk/react";
import type { ChatsRow, WorkspacesWorkspace, WorkspacesWorkspaceList } from "@nyte-ai/sdk/server";
import { findWorkspace } from "@nyte-ai/sdk/view";
import type { HostStore } from "../store/host-store.ts";

export const PROJECT_KEY = "project";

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

export function useChosenProject(
  { data }: HostStore,
  workspaces: FeedState<WorkspacesWorkspaceList>,
  newestFirst: readonly ChatsRow[],
): Projects {
  const [chosenId, choose] = useMMKVString(PROJECT_KEY, data);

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
      newestChatProject(available, newestFirst) ??
      available[0],
    choose,
  };
}

function newestChatProject(
  available: readonly WorkspacesWorkspace[],
  newestFirst: readonly ChatsRow[],
): WorkspacesWorkspace | undefined {
  for (const row of newestFirst) {
    const project = findWorkspace(row.project ?? row.folder, available);

    if (project !== undefined) return project;
  }

  return undefined;
}

export function projectName(project: WorkspacesWorkspace): string {
  return project.name.trim() || folderLabel(project.path).name;
}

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
