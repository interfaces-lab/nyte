import type { Connection } from "../connect/index.ts";
import type {
  ChatsRunView,
  WorkspaceChange,
  WorkspaceChanged,
  WorkspaceFile,
} from "../server/client.ts";

export type FileStatus = "added" | "deleted" | "modified" | "renamed" | "untracked" | "conflicted";

export type LineStat =
  | { readonly kind: "text"; readonly added: number; readonly removed: number }
  | { readonly kind: "binary" }
  | { readonly kind: "unknown" };

export interface GitComparison {
  readonly old: string;
  readonly new: string;
}

export const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

const STATUSES: readonly FileStatus[] = [
  "added",
  "deleted",
  "modified",
  "renamed",
  "untracked",
  "conflicted",
];

export function fileStatus(status: string): FileStatus {
  return STATUSES.find((known) => known === status) ?? "modified";
}

export function changedStatus(change: Pick<WorkspaceChanged, "status" | "untracked">): FileStatus {
  return change.untracked === true ? "untracked" : fileStatus(change.status);
}

export function changedStat(change: WorkspaceChanged): LineStat {
  if (change.binary === true) return { kind: "binary" };

  if (change.status === "conflicted" || change.limit !== undefined) return { kind: "unknown" };

  return { kind: "text", added: change.added, removed: change.removed };
}

export function hasStagedChanges(file: WorkspaceFile): boolean {
  return file.index !== undefined && file.index !== "";
}

export type PatchContent =
  | { readonly kind: "text"; readonly patch: string }
  | { readonly kind: "binary" }
  | { readonly kind: "empty" }
  | { readonly kind: "too_large"; readonly limit: number }
  | { readonly kind: "conflicted" };

export function patchContent(diff: WorkspaceChanged): PatchContent {
  if (diff.binary === true) return { kind: "binary" };

  if (diff.patch === undefined) {
    if (diff.limit !== undefined) return { kind: "too_large", limit: diff.limit };

    return diff.status === "conflicted" ? { kind: "conflicted" } : { kind: "empty" };
  }

  return diff.patch === "" ? { kind: "empty" } : { kind: "text", patch: diff.patch };
}

export type WorktreeScope = "uncommitted" | "staged" | "unstaged";

export interface WorktreeFile {
  readonly path: string;
  readonly kind: FileStatus;
  readonly from?: string;
}

export function worktreeComparison(
  snapshot: WorkspaceChange | undefined,
  scope: WorktreeScope,
): GitComparison {
  const head = snapshot?.repository?.head === undefined ? EMPTY_TREE : "HEAD";

  switch (scope) {
    case "uncommitted":
      return { old: head, new: "worktree" };
    case "staged":
      return { old: head, new: "index" };
    case "unstaged":
      return { old: "index", new: "worktree" };
    default: {
      const _exhaustive: never = scope;

      return _exhaustive;
    }
  }
}

export function scopeFiles(
  snapshot: WorkspaceChange | undefined,
  scope: WorktreeScope,
): readonly WorktreeFile[] | undefined {
  if (snapshot?.repository === undefined) return undefined;

  switch (scope) {
    case "uncommitted":
      return snapshot.files.map((file) => ({
        path: file.path,
        kind: fileStatus(file.status),
        ...(file.from === undefined ? {} : { from: file.from }),
      }));
    case "staged":
      return snapshot.files
        .filter(hasStagedChanges)
        .map((file) => ({ path: file.path, kind: fileStatus(file.index ?? file.status) }));
    case "unstaged":
      return snapshot.files
        .filter(
          (file) =>
            (file.worktree !== undefined && file.worktree !== "") || file.conflict !== undefined,
        )
        .map((file) => ({
          path: file.path,
          kind: fileStatus(
            file.conflict === undefined ? (file.worktree ?? file.status) : "conflicted",
          ),
        }));
    default: {
      const _exhaustive: never = scope;

      return _exhaustive;
    }
  }
}

export function runComparison(run: ChatsRunView): GitComparison | undefined {
  const before = run.changes?.before ?? run.before;
  const after = run.changes?.after ?? run.after;

  return before === undefined || after === undefined ? undefined : { old: before, new: after };
}

export function threadComparison(runs: readonly ChatsRunView[]): GitComparison | undefined {
  const ordered = runs.toSorted((left, right) => left.created_at.localeCompare(right.created_at));
  const first = ordered.map(runComparison).find((comparison) => comparison !== undefined);
  const last = ordered.map(runComparison).findLast((comparison) => comparison !== undefined);

  return first === undefined || last === undefined ? undefined : { old: first.old, new: last.new };
}

export interface RevertTarget {
  readonly path: string;
  readonly untracked: boolean;
  readonly added?: boolean;
  readonly staged: boolean;
  readonly from?: string;
}

export function revertConfirmation(target: RevertTarget) {
  if (target.untracked || target.added === true) {
    return {
      title: "Delete File",
      description: `${target.path} ${target.untracked ? "is untracked" : "is new since the last commit"}, so reverting it deletes the file permanently. This can’t be undone.`,
      confirmLabel: "Delete File",
      pendingLabel: "Deleting…",
    };
  }

  return {
    title: "Revert Changes",
    description: `${target.path} goes back to the last commit, and its changes are lost. This can’t be undone.`,
    confirmLabel: "Revert Changes",
    pendingLabel: "Reverting…",
  };
}

export function revertPaths(target: Pick<RevertTarget, "path" | "from">): readonly string[] {
  return target.from === undefined ? [target.path] : [target.path, target.from];
}

export type DiscardOutcome =
  | { readonly kind: "done" }
  | { readonly kind: "failed"; readonly reason: string };

export async function discardFile(
  connection: Pick<Connection, "call">,
  folder: string | undefined,
  paths: readonly string[],
  staged: boolean,
): Promise<DiscardOutcome> {
  try {
    if (folder === undefined) throw new Error("Open a folder to read its repository");
    if (staged) await connection.call("git.unstage", { folder, paths: [...paths] });
    await connection.call("git.discard", { folder, paths: [...paths] });

    return { kind: "done" };
  } catch (error) {
    return {
      kind: "failed",
      reason: error instanceof Error ? error.message : "Couldn’t discard this file.",
    };
  }
}
