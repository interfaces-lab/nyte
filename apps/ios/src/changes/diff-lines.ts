import type { WorkspaceChanged } from "@nyte-ai/sdk/server";
import { changedStatus, diffLineCount, patchContent, readHunks } from "@nyte-ai/sdk/view";
import type { FileStatus, Hunk, PatchContent, RevertTarget } from "@nyte-ai/sdk/view";

/** One changed file the screen lists, with its diff when the host sent one as text. */
export interface FileChange {
  /** Unique in the list: a file the agent edited in several runs appears once per run. */
  readonly key: string;
  /** From the repository's root. */
  readonly path: string;
  readonly status: FileStatus;
  readonly added: number;
  readonly removed: number;
  /** Shown after the folder, such as "Edit 2 of 3" or why there is no diff. */
  readonly detail: string | undefined;
  readonly hunks: readonly Hunk[];
  readonly lineCount: number;
  /** The file as the working tree holds it now, which Discard throws away; undefined for a past edit. */
  readonly revert: RevertTarget | undefined;
}

/** Files under one heading. All Changes titles its groups Staged, Unstaged and Untracked. */
export interface FileGroup {
  readonly title: string | undefined;
  readonly files: readonly FileChange[];
}

const NO_DIFF: Record<Exclude<PatchContent["kind"], "text">, string> = {
  binary: "Binary file",
  empty: "Empty file",
  too_large: "Too large to show",
  conflicted: "Unresolved conflicts",
};

/** A file from `git.patches`, with `detail` after its folder when it has a diff to show. */
export function fileChange({
  entry,
  key,
  detail,
  revert,
}: {
  entry: WorkspaceChanged;
  key: string;
  detail?: string;
  revert?: RevertTarget;
}): FileChange {
  const content = patchContent(entry);
  const hunks = content.kind === "text" ? readHunks(content.patch) : [];

  return {
    key,
    path: entry.path,
    status: changedStatus(entry),
    added: content.kind === "text" ? entry.added : 0,
    removed: content.kind === "text" ? entry.removed : 0,
    detail: content.kind === "text" ? detail : NO_DIFF[content.kind],
    hunks,
    lineCount: diffLineCount(hunks),
    revert,
  };
}

/** The agent's edits across runs, a file edited in several runs once per run in run order. */
export function agentFiles(perRun: readonly (readonly WorkspaceChanged[])[]): FileChange[] {
  const entries = perRun.flatMap((entries, run) => entries.map((entry) => ({ entry, run })));
  const paths = [...new Set(entries.map(({ entry }) => entry.path))];

  return paths.flatMap((path) => {
    const edits = entries.filter(({ entry }) => entry.path === path);

    return edits.map(({ entry, run }, index) =>
      fileChange({
        entry,
        key: `${String(run)}\u0000${path}`,
        detail:
          edits.length > 1 ? `Edit ${String(index + 1)} of ${String(edits.length)}` : undefined,
      }),
    );
  });
}

/** The changed files' paths, a renamed file's old place too, as `git.patches` takes them. */
export function changedPaths(entries: readonly WorkspaceChanged[]): string[] {
  return entries.flatMap((entry) =>
    entry.from === undefined ? [entry.path] : [entry.path, entry.from],
  );
}
