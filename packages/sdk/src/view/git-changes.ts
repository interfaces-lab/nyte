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

export type StagedState = "staged" | "partly" | "unstaged" | "conflicted";

export function stagedState(file: WorkspaceFile): StagedState {
  if (file.conflict !== undefined) return "conflicted";
  if (!hasStagedChanges(file)) return "unstaged";

  return file.worktree === undefined || file.worktree === "" ? "staged" : "partly";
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

export interface RevertTarget {
  readonly path: string;
  readonly untracked: boolean;
  readonly added?: boolean;
  /** The file is unstaged first, so it goes back to the last commit and not to what is staged. */
  readonly staged: boolean;
  readonly from?: string;
  readonly conflicted?: boolean;
  /** The staged version stays, and only what changed after it is lost. */
  readonly keepsStaged?: boolean;
}

/** git lists an untracked folder with a repository of its own as one path that ends in a slash. */
export function namesRepository(path: string): boolean {
  return path.endsWith("/");
}

const NOT_IN_HEAD: ReadonlySet<string> = new Set(["added_by_them", "deleted_by_us"]);

export function revertTarget(file: WorkspaceFile, scope: WorktreeScope): RevertTarget {
  const { path, conflict } = file;

  if (conflict !== undefined) {
    return {
      path,
      untracked: false,
      added: NOT_IN_HEAD.has(conflict),
      staged: true,
      conflicted: true,
    };
  }

  const addedWithoutContent = file.worktree === "added";

  if (scope === "unstaged" && !addedWithoutContent) {
    return {
      path,
      untracked: file.worktree === "untracked",
      staged: false,
      keepsStaged: hasStagedChanges(file),
    };
  }

  return {
    path,
    untracked: file.status === "untracked",
    added: file.status === "added",
    staged: hasStagedChanges(file) || addedWithoutContent,
    ...(file.from === undefined ? {} : { from: file.from }),
  };
}

export function revertConfirmation(target: RevertTarget) {
  if (target.untracked || target.added === true) {
    return {
      title: "Delete File",
      description: `${target.path} ${target.untracked ? "is untracked" : "isn’t in the last commit"}, so reverting it moves the file to the Trash.`,
      confirmLabel: "Delete File",
      pendingLabel: "Deleting…",
    };
  }

  const back =
    target.keepsStaged === true
      ? "goes back to its staged version, and what changed after it was staged is lost"
      : target.conflicted === true
        ? "goes back to the last commit, and both the conflict and the incoming changes are dropped"
        : "goes back to the last commit, and its changes are lost";

  return {
    title: "Revert Changes",
    description: `${target.path} ${back}. This can’t be undone.`,
    confirmLabel: "Revert Changes",
    pendingLabel: "Reverting…",
  };
}

export function revertPaths(target: Pick<RevertTarget, "path" | "from">): readonly string[] {
  return target.from === undefined ? [target.path] : [target.path, target.from];
}

/** Answers why the files couldn't go back, or nothing once they have. */
export async function discardFile(
  connection: Pick<Connection, "call" | "supports">,
  folder: string | undefined,
  paths: readonly string[],
  staged: boolean,
): Promise<string | undefined> {
  if (folder === undefined) return "Open a folder to read its repository";

  if (staged && !connection.supports("git.discard", "staged")) {
    return "Reverting staged changes needs a newer Nyte server. Unstage the file, then revert it.";
  }

  return connection
    .call("git.discard", { folder, paths: [...paths], ...(staged ? { staged } : {}) })
    .then(
      () => undefined,
      (error: unknown) => (error instanceof Error ? error.message : "Couldn’t discard this file."),
    );
}
