import type { Connection } from "@nyte-ai/sdk/connect";
import type { WorkspaceRepository } from "@nyte-ai/sdk/server";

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

/** Pushes the folder's branch, and says why the push failed, or null when it didn't. */
export async function pushBranch(connection: Connection, folder: string): Promise<string | null> {
  const result = await connection.call("git.push", {
    folder,
    id: `push_${crypto.randomUUID().toLowerCase()}`,
  });

  switch (result.outcome) {
    case undefined:
    case "pushed":
    case "up_to_date":
      return null;
    case "rejected":
    case "failed":
    case "unknown":
      return result.detail !== undefined && result.detail.length > 0
        ? result.detail
        : `Push ${result.outcome}.`;
    default: {
      const exhaustive: never = result.outcome;

      return exhaustive;
    }
  }
}
