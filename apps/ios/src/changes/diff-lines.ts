import type { WorkspaceChanged } from "@nyte-ai/sdk/server";
import { changedStatus, diffLineCount, patchContent, readHunks } from "@nyte-ai/sdk/view";
import type { FileStatus, Hunk, PatchContent, RevertTarget } from "@nyte-ai/sdk/view";

export interface FileChange {
  readonly key: string;
  readonly path: string;
  readonly status: FileStatus;
  readonly added: number;
  readonly removed: number;
  readonly detail: string | undefined;
  readonly hunks: readonly Hunk[];
  readonly lineCount: number;
  readonly revert: RevertTarget | undefined;
}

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

export interface RunPatches {
  readonly run: string;
  readonly entries: readonly WorkspaceChanged[];
}

export function agentFiles(perRun: readonly RunPatches[]): FileChange[] {
  const entries = perRun.flatMap(({ run, entries }) => entries.map((entry) => ({ entry, run })));
  const paths = [...new Set(entries.map(({ entry }) => entry.path))];

  return paths.flatMap((path) => {
    const edits = entries.filter(({ entry }) => entry.path === path);

    return edits.map(({ entry, run }, index) =>
      fileChange({
        entry,
        key: `${run}\u0000${path}`,
        detail:
          edits.length > 1 ? `Edit ${String(index + 1)} of ${String(edits.length)}` : undefined,
      }),
    );
  });
}
