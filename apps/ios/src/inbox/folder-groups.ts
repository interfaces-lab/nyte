import type { ChatsRow, IdWorkspace } from "@nyte-ai/sdk/server";
import { findWorkspace } from "@nyte-ai/sdk/view";
import type { ChatMarks, TaskState } from "@nyte-ai/sdk/view";
import { activityAt } from "./sessions.ts";

export const NO_FOLDER = "No folder";

export const NO_FOLDER_KEY = "none";

export const PINNED = "Pinned";

export const PINNED_KEY = "pinned";

export interface NamedFolder {
  readonly id: IdWorkspace;
  readonly path: string;
  readonly name: string;
}

export function chatFolder(
  row: ChatsRow,
  folders: readonly NamedFolder[],
): NamedFolder | undefined {
  return findWorkspace(row.project ?? row.folder, folders);
}

export interface FolderGroup {
  readonly key: string;
  readonly workspace: IdWorkspace | undefined;
  readonly name: string;
  readonly rows: readonly ChatsRow[];
}

export type InboxItem =
  | {
      readonly kind: "folder";
      readonly key: string;
      readonly group: FolderGroup;
      readonly folded: boolean;
      readonly first: boolean;
    }
  | {
      readonly kind: "session";
      readonly key: string;
      readonly row: ChatsRow;
      readonly first: boolean;
      readonly last: boolean;
    };

const RANKS: Record<TaskState, number> = {
  waiting: 0,
  working: 1,
  background: 1,
  retrying: 1,
  failed: 2,
  done: 3,
};

export function byAttention(rows: readonly ChatsRow[], marks: ChatMarks): ChatsRow[] {
  return rows.toSorted(
    (left, right) =>
      Number(right.pinned === true) - Number(left.pinned === true) ||
      RANKS[marks(left)] - RANKS[marks(right)] ||
      activityAt(right) - activityAt(left),
  );
}

export function folderGroups(
  rows: readonly ChatsRow[],
  folders: readonly NamedFolder[],
  marks: ChatMarks,
): FolderGroup[] {
  const pinned: ChatsRow[] = [];
  const inFolder = new Map<IdWorkspace | undefined, ChatsRow[]>();

  for (const row of rows) {
    if (row.pinned === true) {
      pinned.push(row);
      continue;
    }

    const id = chatFolder(row, folders)?.id;
    const group = inFolder.get(id);

    if (group === undefined) inFolder.set(id, [row]);
    else group.push(row);
  }

  const placed = [...folders, undefined].flatMap((folder): FolderGroup[] => {
    const group = inFolder.get(folder?.id);

    return group === undefined
      ? []
      : [
          {
            key: folder?.id ?? NO_FOLDER_KEY,
            workspace: folder?.id,
            name: folder?.name ?? NO_FOLDER,
            rows: byAttention(group, marks),
          },
        ];
  });

  return pinned.length === 0
    ? placed
    : [
        { key: PINNED_KEY, workspace: undefined, name: PINNED, rows: byAttention(pinned, marks) },
        ...placed,
      ];
}

export function inboxItems(
  groups: readonly FolderGroup[],
  folded: ReadonlySet<string> = new Set(),
): InboxItem[] {
  return groups.flatMap((group, index): InboxItem[] => {
    const closed = folded.has(group.key);
    const header: InboxItem = {
      kind: "folder",
      key: `folder/${group.key}`,
      group,
      folded: closed,
      first: index === 0,
    };

    if (closed) return [header];

    return [
      header,
      ...group.rows.map((row, at): InboxItem => ({
        kind: "session",
        key: row.id,
        row,
        first: at === 0,
        last: at === group.rows.length - 1,
      })),
    ];
  });
}
