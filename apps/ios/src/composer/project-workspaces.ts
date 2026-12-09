import type { SessionInfo, WorkspaceInfo } from "@nyte-ai/sdk";

/** The project owning a chat's workspace, including an isolated worktree. */
export function workspaceProject(
  workspace: SessionInfo["workspace"],
  workspaces: readonly Pick<WorkspaceInfo, "id" | "isolation">[],
): SessionInfo["workspace"] {
  return workspaces.find((candidate) => candidate.id === workspace)?.isolation?.source ?? workspace;
}
