import type { ChatsRunView, IdRun, WorkspaceCommit } from "@nyte-ai/sdk/server";
import { EMPTY_TREE, fileStatus, hasStagedChanges } from "./git.ts";
import type { FileStatus, GitComparison, GitStatus } from "./git.ts";
import type { WorkbenchChangesScope } from "./model.ts";

type TurnChangesScope = Extract<WorkbenchChangesScope, { kind: "turn" }>;

/** A changed file of the working tree, the old `editor/worktree-files.ts` row. */
export interface WorktreeFile {
  readonly path: string;
  readonly kind: FileStatus;
  /** Where a renamed file came from. */
  readonly from?: string;
}

export interface ChangeScopeStats {
  readonly added: number;
  readonly removed: number;
}

export interface ChangeTotals {
  readonly fileCount: number;
  readonly stats: ChangeScopeStats | undefined;
}

export type ChangeScopeRead =
  | { readonly kind: "pending" }
  | { readonly kind: "files"; readonly fileCount: number }
  | {
      readonly kind: "ready";
      readonly stats: ChangeScopeStats;
      readonly fileCount: number;
    };

export interface ChangesScopeOption {
  readonly scope: WorkbenchChangesScope;
  readonly label: string;
  readonly detail: string | undefined;
  readonly read: ChangeScopeRead;
}

export interface TurnChangeOption {
  readonly scope: TurnChangesScope;
  readonly run: IdRun | null;
  readonly label: string;
  readonly files: readonly string[];
  /** The run's snapshots, which `git.changes` compares. */
  readonly comparison: GitComparison | undefined;
}

function runComparison(run: ChatsRunView): GitComparison | undefined {
  const before = run.changes?.before ?? run.before;
  const after = run.changes?.after ?? run.after;

  return before === undefined || after === undefined ? undefined : { old: before, new: after };
}

/** One option per run of the chat, newest first: the new server records changes per run, not per turn. */
export function turnChangeOptions(runs: readonly ChatsRunView[]): readonly TurnChangeOption[] {
  const ordered = runs.toSorted((left, right) => left.created_at.localeCompare(right.created_at));

  return ordered
    .map((run, index): TurnChangeOption => ({
      scope: { kind: "turn", turnId: run.id },
      run: run.id,
      label: index === ordered.length - 1 ? "Latest" : `Turn ${String(index + 1)}`,
      files: (run.changes?.files ?? []).map((file) => file.path),
      comparison: runComparison(run),
    }))
    .reverse();
}

/** What the whole chat changed: from the first run's snapshot before it to the last one's after. */
export function threadComparison(runs: readonly ChatsRunView[]): GitComparison | undefined {
  const ordered = runs.toSorted((left, right) => left.created_at.localeCompare(right.created_at));
  const first = ordered.map(runComparison).find((comparison) => comparison !== undefined);
  const last = ordered.map(runComparison).findLast((comparison) => comparison !== undefined);

  return first === undefined || last === undefined ? undefined : { old: first.old, new: last.new };
}

export function sameTurnOptions(
  previous: readonly TurnChangeOption[],
  next: readonly TurnChangeOption[],
): boolean {
  return (
    previous.length === next.length &&
    previous.every((option, index) => {
      const other = next[index];

      return (
        other !== undefined &&
        option.scope.turnId === other.scope.turnId &&
        option.run === other.run &&
        option.label === other.label &&
        option.comparison?.old === other.comparison?.old &&
        option.comparison?.new === other.comparison?.new &&
        option.files.length === other.files.length &&
        option.files.every((file, at) => other.files[at] === file)
      );
    })
  );
}

export function visibleTurnOptions(
  options: readonly TurnChangeOption[],
  showAll: boolean,
  selectedTurnId: TurnChangesScope["turnId"] | undefined,
): readonly TurnChangeOption[] {
  if (showAll) return options;

  return options.filter(
    (option) => option.files.length > 0 || option.scope.turnId === selectedTurnId,
  );
}

function headState(snapshot: GitStatus | undefined): string {
  return snapshot?.repository?.head === undefined ? EMPTY_TREE : "HEAD";
}

/** The two states a working-tree or commit scope compares, the old `GitScope` request. */
export function vcsRequestForScope(
  scope: WorkbenchChangesScope,
  snapshot: GitStatus | undefined,
): GitComparison | undefined {
  switch (scope.kind) {
    case "uncommitted":
      return { old: headState(snapshot), new: "worktree" };
    case "staged":
      return { old: headState(snapshot), new: "index" };
    case "unstaged":
      return { old: "index", new: "worktree" };
    case "commit":
      return { old: scope.base, new: scope.oid };
    case "thread":
    case "turn":
      return undefined;
    default: {
      const _exhaustive: never = scope;

      return _exhaustive;
    }
  }
}

export interface ChangesRepository {
  readonly root: string;
  readonly revision: string;
}

export function changesRepository(snapshot: GitStatus | undefined): ChangesRepository | undefined {
  return snapshot?.repository === undefined
    ? undefined
    : { root: snapshot.repository.root, revision: snapshot.cursor };
}

function worktreeFiles(snapshot: GitStatus): readonly WorktreeFile[] {
  return snapshot.files.map((file) => ({
    path: file.path,
    kind: fileStatus(file.status),
    ...(file.from === undefined ? {} : { from: file.from }),
  }));
}

export function scopeFiles(
  snapshot: GitStatus | undefined,
  scope: "uncommitted" | "staged" | "unstaged",
): readonly WorktreeFile[] | undefined {
  if (snapshot?.repository === undefined) return undefined;

  switch (scope) {
    case "uncommitted":
      return worktreeFiles(snapshot);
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

function workingTreeOption(
  scope: WorkbenchChangesScope,
  files: readonly WorktreeFile[] | undefined,
): ChangesScopeOption {
  return {
    scope,
    label: changesScopeLabel(scope, []),
    detail: undefined,
    read: files === undefined ? { kind: "pending" } : { kind: "files", fileCount: files.length },
  };
}

export function workingTreeScopeOptions(
  snapshot: GitStatus | undefined,
): readonly ChangesScopeOption[] {
  return [
    workingTreeOption({ kind: "uncommitted" }, scopeFiles(snapshot, "uncommitted")),
    workingTreeOption({ kind: "staged" }, scopeFiles(snapshot, "staged")),
    workingTreeOption({ kind: "unstaged" }, scopeFiles(snapshot, "unstaged")),
  ];
}

export function commitScopeOptions(
  commits: readonly WorkspaceCommit[],
  readByOid: ReadonlyMap<string, ChangeScopeRead>,
): readonly ChangesScopeOption[] {
  return commits.map((commit) => ({
    scope: { kind: "commit", oid: commit.id, base: commit.parents[0] ?? EMPTY_TREE },
    label: commit.subject,
    detail: `${commit.id.slice(0, 7)} · ${commit.author}`,
    read: readByOid.get(commit.id) ?? { kind: "pending" },
  }));
}

export function sessionScopeOption(): ChangesScopeOption {
  return {
    scope: { kind: "thread" },
    label: changesScopeLabel({ kind: "thread" }, []),
    detail: undefined,
    read: { kind: "pending" },
  };
}

export function changesScopeLabel(
  scope: WorkbenchChangesScope,
  turnOptions: readonly TurnChangeOption[],
): string {
  switch (scope.kind) {
    case "uncommitted":
      return "Uncommitted";
    case "staged":
      return "Staged";
    case "unstaged":
      return "Unstaged";
    case "thread":
      return "This Chat";
    case "turn":
      return turnOptions.find((option) => option.scope.turnId === scope.turnId)?.label ?? "Turn";
    case "commit":
      return scope.oid.slice(0, 7);
    default: {
      const _exhaustive: never = scope;

      return _exhaustive;
    }
  }
}

export type BranchReadout =
  | { readonly kind: "detached"; readonly label: string }
  | { readonly kind: "unborn"; readonly label: string }
  | {
      readonly kind: "attached";
      readonly label: string;
      readonly upstream: string | null;
      readonly ahead: number;
      readonly behind: number;
    };

export function branchReadout(snapshot: GitStatus | undefined): BranchReadout | undefined {
  const repository = snapshot?.repository;

  if (repository === undefined) return undefined;

  if (repository.branch === undefined || repository.branch === "") {
    return {
      kind: "detached",
      label: repository.head === undefined ? "HEAD" : repository.head.slice(0, 7),
    };
  }

  if (repository.head === undefined) return { kind: "unborn", label: repository.branch };

  return {
    kind: "attached",
    label: repository.branch,
    upstream: repository.upstream?.name ?? null,
    ahead: repository.upstream?.ahead ?? 0,
    behind: repository.upstream?.behind ?? 0,
  };
}

export function changesSummary(totals: ChangeTotals) {
  const files = totals.fileCount;
  const added = totals.stats?.added ?? 0;
  const removed = totals.stats?.removed ?? 0;

  const label =
    files === 0
      ? "No changes"
      : added + removed > 0
        ? "Changes"
        : `${String(files)} changed ${files === 1 ? "file" : "files"}`;

  return { label, changed: files > 0, added, removed };
}
