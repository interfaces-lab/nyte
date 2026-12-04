import { readHunks } from "@nyte-ai/schema";
import type { Hunk } from "@nyte-ai/schema";
import type { FileStatus, PatchEntry, PatchSet } from "@nyte-ai/sdk";

/** One changed file the screen lists, with its diff when the host sent one as text. */
export interface FileChange {
  /** Unique in the list: a file the agent edited in several runs appears once per run. */
  readonly key: string;
  readonly path: string;
  readonly status: FileStatus;
  readonly added: number;
  readonly removed: number;
  /** Shown after the folder, such as "Edit 2 of 3" or why there is no diff. */
  readonly detail: string | undefined;
  readonly hunks: readonly Hunk[];
  readonly lineCount: number;
}

/** Files under one heading. All Changes titles its groups Staged, Unstaged and Untracked. */
export interface FileGroup {
  readonly title: string | undefined;
  readonly files: readonly FileChange[];
}

export type DiffLine =
  | { readonly kind: "hunk"; readonly text: string }
  | {
      readonly kind: "context" | "added" | "removed";
      readonly number: number;
      readonly text: string;
    };

const NO_DIFF: Record<Exclude<PatchEntry["kind"], "text">, string> = {
  binary: "Binary file",
  empty: "Empty file",
  "too-large": "Too large to show",
  failed: "Couldn\u2019t read the diff",
};

/** The entries of the last set a patch stream sends; each set replaces the one before. */
export async function lastPatches(stream: AsyncIterable<PatchSet>): Promise<PatchEntry[]> {
  let last: PatchSet | undefined;

  for await (const set of stream) last = set;

  return [...(last?.entries.values() ?? [])];
}

export function fileChange(entry: PatchEntry, detail?: string): FileChange {
  const hunks = entry.kind === "text" ? readHunks(entry.patch) : [];
  const said = entry.kind === "text" ? detail : NO_DIFF[entry.kind];

  return {
    key: `${entry.path}\u0000${detail ?? ""}`,
    path: entry.path,
    status: entry.status,
    added: entry.kind === "text" ? entry.added : 0,
    removed: entry.kind === "text" ? entry.removed : 0,
    detail: said,
    hunks,
    lineCount: hunks.reduce((count, hunk) => count + hunk.lines.length + 1, 0),
  };
}

/** The agent's edits across runs, a file edited in several runs once per run in run order. */
export function agentFiles(perRun: readonly (readonly PatchEntry[])[]): FileChange[] {
  const entries = perRun.flat();
  const paths = [...new Set(entries.map((entry) => entry.path))];

  return paths.flatMap((path) => {
    const edits = entries.filter((entry) => entry.path === path);

    return edits.map((entry, index) =>
      fileChange(
        entry,
        edits.length > 1 ? `Edit ${String(index + 1)} of ${String(edits.length)}` : undefined,
      ),
    );
  });
}

/** The diff's first `limit` lines, numbered on the new side and, for removals, the old side. */
export function diffLines(hunks: readonly Hunk[], limit: number): DiffLine[] {
  const lines = hunks.flatMap((hunk): DiffLine[] => {
    let oldLine = hunk.oldStart;
    let newLine = hunk.newStart;
    const header = hunk.header === null || hunk.header === "" ? "" : ` ${hunk.header}`;

    const body = hunk.lines.map((line): DiffLine => {
      if (line.kind === "add") {
        newLine += 1;

        return { kind: "added", number: newLine - 1, text: line.text };
      }

      oldLine += 1;

      if (line.kind === "remove") return { kind: "removed", number: oldLine - 1, text: line.text };

      newLine += 1;

      return { kind: "context", number: newLine - 1, text: line.text };
    });

    return [
      {
        kind: "hunk",
        text: `@@ -${String(hunk.oldStart)},${String(hunk.oldLines)} +${String(hunk.newStart)},${String(hunk.newLines)} @@${header}`,
      },
      ...body,
    ];
  });

  return lines.slice(0, limit);
}
