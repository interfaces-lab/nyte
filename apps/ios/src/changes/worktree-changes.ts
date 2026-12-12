import type { Connection } from "@nyte-ai/sdk/connect";
import type { WorkspaceChange, WorkspaceChanged } from "@nyte-ai/sdk/server";
import { fileStatus, hasStagedChanges, scopeFiles, worktreeComparison } from "@nyte-ai/sdk/view";
import type { RevertTarget, WorktreeFile, WorktreeScope } from "@nyte-ai/sdk/view";
import { fileChange } from "./diff-lines.ts";
import type { FileChange, FileGroup } from "./diff-lines.ts";
import { comparisonPatches } from "./run-patches.ts";

/** What the files the chat changed look like on the Mac now, whoever changed them since. */
export async function loadChatFiles({
  connection,
  folder,
  snapshot,
  paths,
}: {
  connection: Connection;
  folder: string;
  snapshot: WorkspaceChange;
  paths: readonly string[];
}): Promise<FileGroup[]> {
  if (paths.length === 0) return [];
  const comparison = worktreeComparison(snapshot, "uncommitted");
  const entries = await comparisonPatches(connection, folder, comparison, paths);

  if (entries.length === 0) return [];

  return [
    {
      title: undefined,
      files: entries.map((entry) =>
        fileChange({ entry, key: entry.path, revert: revertTarget(snapshot, entry.path) }),
      ),
    },
  ];
}

const GROUPS = [
  { title: "Staged", scope: "staged" },
  { title: "Unstaged", scope: "unstaged" },
  { title: "Untracked", scope: "unstaged" },
] as const satisfies readonly { title: string; scope: WorktreeScope }[];

/** Every change on the Mac since the last commit, as Staged, Unstaged and Untracked. */
export async function loadAllChanges({
  connection,
  folder,
  snapshot,
}: {
  connection: Connection;
  folder: string;
  snapshot: WorkspaceChange;
}): Promise<FileGroup[]> {
  const groups = GROUPS.map((group) => ({
    ...group,
    rows: (scopeFiles(snapshot, group.scope) ?? []).filter(
      (row) => (row.kind === "untracked") === (group.title === "Untracked"),
    ),
  })).filter((group) => group.rows.length > 0);

  return Promise.all(
    groups.map(async (group) => {
      const paths = group.rows.flatMap((row) =>
        row.from === undefined ? [row.path] : [row.path, row.from],
      );
      const entries = await comparisonPatches(
        connection,
        folder,
        worktreeComparison(snapshot, group.scope),
        paths,
      );

      return {
        title: group.title,
        files: group.rows.map((row) => groupFile(group.title, row, entries, snapshot)),
      };
    }),
  );
}

function groupFile(
  title: string,
  row: WorktreeFile,
  entries: readonly WorkspaceChanged[],
  snapshot: WorkspaceChange,
): FileChange {
  const key = `${title}\u0000${row.path}`;
  const revert = revertTarget(snapshot, row.path);
  const entry = entries.find((candidate) => candidate.path === row.path);

  if (entry !== undefined) return { ...fileChange({ entry, key, revert }), status: row.kind };

  return {
    key,
    path: row.path,
    status: row.kind,
    added: 0,
    removed: 0,
    detail: undefined,
    hunks: [],
    lineCount: 0,
    revert,
  };
}

function revertTarget(snapshot: WorkspaceChange, path: string): RevertTarget | undefined {
  const file = snapshot.files.find((candidate) => candidate.path === path);

  if (file === undefined) return undefined;
  const status = fileStatus(file.status);

  return {
    path,
    untracked: status === "untracked",
    added: status === "added",
    staged: hasStagedChanges(file),
    ...(file.from === undefined ? {} : { from: file.from }),
  };
}
