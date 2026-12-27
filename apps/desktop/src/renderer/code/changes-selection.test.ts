import type { WorkspaceFile } from "@nyte-ai/sdk/server";
import { describe, expect, test } from "vitest";
import {
  EMPTY_SELECTION,
  batchDiscardConfirmation,
  pruneRowSelection,
  rowKey,
  selectAllRows,
  selectRowRange,
  selectedFiles,
} from "./changes-selection.ts";
import type { ChangesRow, FileChangeRow } from "./changes-selection.ts";

const file = (path: string, extra: Partial<WorkspaceFile> = {}): WorkspaceFile => ({
  id: path,
  path,
  status: "modified",
  worktree: "modified",
  ...extra,
});

const stagedRow = (path: string): FileChangeRow => ({
  kind: "file",
  scope: "staged",
  file: file(path, { index: "modified", worktree: undefined }),
});

const unstagedRow = (path: string, extra: Partial<WorkspaceFile> = {}): FileChangeRow => ({
  kind: "file",
  scope: "unstaged",
  file: file(path, extra),
});

const ROWS: readonly ChangesRow[] = [
  { kind: "section", title: "Staged", count: 1 },
  stagedRow("a.ts"),
  { kind: "section", title: "Changes", count: 3 },
  unstagedRow("a.ts"),
  unstagedRow("b.ts"),
  unstagedRow("c.ts"),
];

const KEYS = ROWS.flatMap((entry) => (entry.kind === "file" ? [rowKey(entry)] : []));

describe("changes selection rules", () => {
  test("range selection extends upward from anchor across sections", () => {
    const up = selectRowRange(
      { keys: new Set(), anchor: "unstaged:a.ts", cursor: "unstaged:a.ts" },
      KEYS,
      "staged:a.ts",
      undefined,
    );

    expect([...up.keys]).toEqual(["staged:a.ts", "unstaged:a.ts"]);
  });

  test("pruning drops vanished keys and preserves reference when unchanged", () => {
    const all = selectAllRows(EMPTY_SELECTION, KEYS);

    expect(pruneRowSelection(all, KEYS)).toBe(all);

    const pruned = pruneRowSelection(all, ["unstaged:b.ts"]);

    expect([...pruned.keys]).toEqual(["unstaged:b.ts"]);
    expect(pruned.anchor).toBeUndefined();
    expect(pruned.cursor).toBeUndefined();
  });

  test("selectedFiles deduplicates partly staged files across sections", () => {
    const all = selectAllRows(EMPTY_SELECTION, KEYS);

    expect(selectedFiles(unstagedRow("a.ts"), all, ROWS).map((entry) => entry.path)).toEqual([
      "a.ts",
      "b.ts",
      "c.ts",
    ]);
  });

  test("batch discard confirmation distinguishes tracked, untracked and mixed selections", () => {
    expect(batchDiscardConfirmation([file("a.ts"), file("b.ts")])).toEqual({
      title: "Revert 2 Files",
      description:
        "2 files go back to the last commit, and their changes are lost. This can’t be undone.",
      confirmLabel: "Revert 2 Files",
      pendingLabel: "Reverting…",
    });

    expect(
      batchDiscardConfirmation([
        file("x.ts", { status: "untracked", worktree: "untracked" }),
        file("y.ts", { status: "added", index: "added", worktree: undefined }),
      ]),
    ).toEqual({
      title: "Delete 2 Files",
      description: "2 files aren’t in the last commit, so reverting them moves them to the Trash.",
      confirmLabel: "Delete 2 Files",
      pendingLabel: "Deleting…",
    });

    expect(
      batchDiscardConfirmation([
        file("a.ts"),
        file("x.ts", { status: "untracked", worktree: "untracked" }),
      ]),
    ).toEqual({
      title: "Revert 2 Files",
      description:
        "1 modified file goes back to the last commit, and 1 untracked or new file moves to the Trash. This can’t be undone.",
      confirmLabel: "Revert 2 Files",
      pendingLabel: "Reverting…",
    });
  });
});
