import type { SessionInfo, WorkspaceInfo } from "@nyte-ai/sdk";

/** The project owning a chat's workspace, including an isolated worktree. */
export function workspaceProject(
  workspace: SessionInfo["workspace"],
  workspaces: readonly Pick<WorkspaceInfo, "id" | "isolation">[],
): SessionInfo["workspace"] {
  return workspaces.find((candidate) => candidate.id === workspace)?.isolation?.source ?? workspace;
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
