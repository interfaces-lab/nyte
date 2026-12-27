import type { WorkspaceFile } from "@nyte-ai/sdk/server";
import { revertTarget } from "@nyte-ai/sdk/view";
import type { DiffScope } from "./split-layout.ts";

/** A file row in the Changes list, scoped to either the index or the work tree. */
export interface FileChangeRow {
  readonly kind: "file";
  readonly file: WorkspaceFile;
  readonly scope: DiffScope;
}

/** A row rendered in the Changes list, either a group heading or a changed file. */
export type ChangesRow =
  | { readonly kind: "section"; readonly title: string; readonly count: number }
  | FileChangeRow;

/** Multi-selection state for file rows in the Changes list. */
export interface ChangesSelection {
  readonly keys: ReadonlySet<string>;
  readonly anchor: string | undefined;
  readonly cursor: string | undefined;
}

/** Empty selection with no anchor or cursor. */
export const EMPTY_SELECTION: ChangesSelection = {
  keys: new Set(),
  anchor: undefined,
  cursor: undefined,
};

/** Stable key identifying a Changes list row. */
export function rowKey(entry: ChangesRow): string {
  return entry.kind === "section" ? entry.title : `${entry.scope}:${entry.file.path}`;
}

/** Toggles one row in the selection, seeding from the active row when starting a multi-selection. */
export function toggleRowSelection(
  state: ChangesSelection,
  key: string,
  activeKey: string | undefined,
): ChangesSelection {
  const keys = new Set(state.keys);

  if (keys.size === 0 && activeKey !== undefined && activeKey !== key) keys.add(activeKey);
  if (keys.has(key)) keys.delete(key);
  else keys.add(key);

  return { keys, anchor: key, cursor: key };
}

/** Selects the contiguous range of file rows from the anchor to the clicked row. */
export function selectRowRange(
  state: ChangesSelection,
  orderedKeys: readonly string[],
  key: string,
  activeKey: string | undefined,
): ChangesSelection {
  const anchor = state.anchor ?? activeKey ?? key;
  const from = orderedKeys.indexOf(anchor);
  const to = orderedKeys.indexOf(key);

  if (from === -1 || to === -1) return { keys: new Set([key]), anchor: key, cursor: key };
  const [start, end] = from <= to ? [from, to] : [to, from];

  return { keys: new Set(orderedKeys.slice(start, end + 1)), anchor, cursor: key };
}

/** Selects every file row currently listed. */
export function selectAllRows(
  state: ChangesSelection,
  orderedKeys: readonly string[],
): ChangesSelection {
  if (orderedKeys.length === 0) return EMPTY_SELECTION;

  return {
    keys: new Set(orderedKeys),
    anchor:
      state.anchor !== undefined && orderedKeys.includes(state.anchor)
        ? state.anchor
        : orderedKeys[0],
    cursor:
      state.cursor !== undefined && orderedKeys.includes(state.cursor)
        ? state.cursor
        : orderedKeys.at(-1),
  };
}

/** Moves the keyboard cursor by one row, either replacing or extending the selection. */
export function stepRowSelection(
  state: ChangesSelection,
  orderedKeys: readonly string[],
  direction: -1 | 1,
  mode: "replace" | "extend",
  activeKey: string | undefined,
): ChangesSelection {
  if (orderedKeys.length === 0) return EMPTY_SELECTION;
  const current = state.cursor ?? state.anchor ?? activeKey;
  const at = current === undefined ? -1 : orderedKeys.indexOf(current);
  const nextIndex =
    at === -1
      ? direction === 1
        ? 0
        : orderedKeys.length - 1
      : Math.max(0, Math.min(orderedKeys.length - 1, at + direction));
  const nextKey = orderedKeys[nextIndex];

  return mode === "extend"
    ? selectRowRange(state, orderedKeys, nextKey, activeKey)
    : { keys: new Set([nextKey]), anchor: nextKey, cursor: nextKey };
}

/** Drops keys that left the list after staging, unstaging or discarding files. */
export function pruneRowSelection(
  state: ChangesSelection,
  orderedKeys: readonly string[],
): ChangesSelection {
  if (state.keys.size === 0 && state.anchor === undefined && state.cursor === undefined) {
    return state;
  }
  const present = new Set(orderedKeys);
  const keys = new Set([...state.keys].filter((key) => present.has(key)));
  const anchor = state.anchor !== undefined && present.has(state.anchor) ? state.anchor : undefined;
  const cursor = state.cursor !== undefined && present.has(state.cursor) ? state.cursor : undefined;

  return keys.size === state.keys.size && anchor === state.anchor && cursor === state.cursor
    ? state
    : { keys, anchor, cursor };
}

/** Resolves the file rows a stage or unstage action applies to, matching VS Code's group-scoped batching. */
export function scopeActionTargets(
  entry: FileChangeRow,
  selection: ChangesSelection,
  rows: readonly ChangesRow[],
): readonly FileChangeRow[] {
  if (!selection.keys.has(rowKey(entry)) || selection.keys.size <= 1) return [entry];

  return rows.filter(
    (row): row is FileChangeRow =>
      row.kind === "file" && row.scope === entry.scope && selection.keys.has(rowKey(row)),
  );
}

/** Resolves unique selected files when acting on a row or a multi-selection. */
export function selectedFiles(
  entry: FileChangeRow,
  selection: ChangesSelection,
  rows: readonly ChangesRow[],
): readonly WorkspaceFile[] {
  const chosen =
    selection.keys.has(rowKey(entry)) && selection.keys.size > 1
      ? rows.filter(
          (row): row is FileChangeRow => row.kind === "file" && selection.keys.has(rowKey(row)),
        )
      : [entry];
  const seen = new Set<string>();

  return chosen.flatMap((row) => {
    if (seen.has(row.file.path)) return [];
    seen.add(row.file.path);

    return [row.file];
  });
}

/** Builds confirmation copy for discarding multiple files in one step. */
export function batchDiscardConfirmation(files: readonly WorkspaceFile[]) {
  const targets = files.map((file) => revertTarget(file, "uncommitted"));
  const removed = targets.filter((target) => target.untracked || target.added === true).length;
  const modified = targets.length - removed;
  const count = String(targets.length);

  if (modified === 0) {
    return {
      title: `Delete ${count} Files`,
      description: `${count} files aren’t in the last commit, so reverting them moves them to the Trash.`,
      confirmLabel: `Delete ${count} Files`,
      pendingLabel: "Deleting…",
    };
  }

  const description =
    removed === 0
      ? `${count} files go back to the last commit, and their changes are lost. This can’t be undone.`
      : `${modified === 1 ? "1 modified file goes" : `${String(modified)} modified files go`} back to the last commit, and ${removed === 1 ? "1 untracked or new file moves" : `${String(removed)} untracked or new files move`} to the Trash. This can’t be undone.`;

  return {
    title: `Revert ${count} Files`,
    description,
    confirmLabel: `Revert ${count} Files`,
    pendingLabel: "Reverting…",
  };
}
