import type { Connection } from "@nyte-ai/sdk/connect";
import type { WorkspaceRepository } from "@nyte-ai/sdk/server";
import { pushBranch } from "@nyte-ai/sdk/view";
import type { GitActionResult } from "@nyte-ai/sdk/view";

function repoPrefix(folder: string, repository: WorkspaceRepository | null): string {
  const root = repository?.root ?? folder;

  return folder.startsWith(`${root}/`) ? `${folder.slice(root.length + 1)}/` : "";
}

export function toLocalPath(
  path: string,
  folder: string,
  repository: WorkspaceRepository | null,
): string | null {
  const prefix = repoPrefix(folder, repository);

  return path.startsWith(prefix) ? path.slice(prefix.length) : null;
}

export function toRepoPath(
  path: string,
  folder: string,
  repository: WorkspaceRepository | null,
): string {
  return `${repoPrefix(folder, repository)}${path}`;
}

/** The open folder as git.commit stages it: its path in the repository, or `.` for all of it. */
export function folderPathspec(folder: string, repository: WorkspaceRepository | null): string {
  return repoPrefix(folder, repository).replace(/\/$/u, "") || ".";
}

export function branchLabel(repository: WorkspaceRepository): string {
  if (repository.branch !== undefined && repository.branch.length > 0) return repository.branch;
  if (repository.head !== undefined && repository.head.length > 0) {
    return repository.head.slice(0, 7);
  }

  return "HEAD";
}

export function formatSyncSummary(ahead: number, behind: number): string {
  const parts: string[] = [];

  if (ahead > 0) parts.push(`↑${String(ahead)}`);
  if (behind > 0) parts.push(`↓${String(behind)}`);

  return parts.join(" ");
}

export function pushFolder(connection: Connection, folder: string): Promise<GitActionResult> {
  return pushBranch(connection, folder, `push_${crypto.randomUUID()}`);
}
