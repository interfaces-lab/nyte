import type { FileStatus, PatchEntry, WorkspaceId } from "@nyte-ai/sdk";
import type { HostClient } from "@nyte-ai/sdk/client";
import { fileChange, lastPatches } from "./diff-lines.ts";
import type { FileChange, FileGroup } from "./diff-lines.ts";

type GitApi = Extract<
  Awaited<ReturnType<ReturnType<HostClient["workspace"]>["git"]>>,
  { kind: "available" }
>["api"];

type GitScope = Parameters<GitApi["patches"]>[0];

interface StatusRow {
  readonly path: string;
  readonly status: FileStatus;
  readonly added: number;
  readonly removed: number;
}

/** What the files the chat changed look like on the Mac now, whoever changed them since. */
export async function loadChatFiles(
  client: HostClient,
  workspace: WorkspaceId,
  paths: readonly string[],
): Promise<FileGroup[]> {
  const git = await openGit(client, workspace);
  const entries = await lastPatches(git.patches({ kind: "worktree" }, [...paths]));

  if (entries.length === 0) return [];

  return [{ title: undefined, files: entries.map((entry) => fileChange(entry)) }];
}

/** Every change on the Mac since the last commit, as Staged, Unstaged and Untracked. */
export async function loadAllChanges(
  client: HostClient,
  workspace: WorkspaceId,
): Promise<FileGroup[]> {
  const git = await openGit(client, workspace);
  const status = await git.status();

  if (status.kind !== "repository") return [];

  const untracked = status.untracked.map((path): StatusRow => ({
    path,
    status: "untracked",
    added: 0,
    removed: 0,
  }));

  const groups = [
    { title: "Staged", scope: { kind: "staged" }, rows: status.staged },
    { title: "Unstaged", scope: { kind: "unstaged" }, rows: status.unstaged },
    { title: "Untracked", scope: { kind: "worktree" }, rows: untracked },
  ] satisfies { title: string; scope: GitScope; rows: readonly StatusRow[] }[];

  return Promise.all(
    groups
      .filter((group) => group.rows.length > 0)
      .map(async (group) => {
        const paths = group.rows.map((row) => row.path);
        const entries = await lastPatches(git.patches(group.scope, paths));

        return {
          title: group.title,
          files: group.rows.map((row) => groupFile(group.title, row, entries)),
        };
      }),
  );
}

async function openGit(client: HostClient, workspace: WorkspaceId): Promise<GitApi> {
  const capability = await client.workspace(workspace).git();

  if (capability.kind !== "available") throw new Error(capability.reason);

  return capability.api;
}

function groupFile(title: string, row: StatusRow, entries: readonly PatchEntry[]): FileChange {
  const entry = entries.find((candidate) => candidate.path === row.path);
  const counted = entry?.kind === "text" ? entry : row;
  const diff = entry === undefined ? undefined : fileChange(entry);

  return {
    key: `${title}\u0000${row.path}`,
    path: row.path,
    status: row.status,
    added: counted.added,
    removed: counted.removed,
    detail: diff?.detail,
    hunks: diff?.hunks ?? [],
    lineCount: diff?.lineCount ?? 0,
  };
}
