import { useEffect, useState } from "react";
import type { ChatsRow, IdChat } from "../server/client.ts";

export function useChildRows(
  live: readonly ChatsRow[],
  parent: IdChat | undefined,
  list: ((parent: IdChat) => Promise<readonly ChatsRow[]>) | undefined,
): readonly ChatsRow[] {
  return useFamilyRows(live, parent, list).rows;
}

export interface FamilyRows {
  readonly rows: readonly ChatsRow[];
  readonly listed: boolean;
}

export function useFamilyRows(
  live: readonly ChatsRow[],
  parent: IdChat | undefined,
  list: ((parent: IdChat) => Promise<readonly ChatsRow[]>) | undefined,
): FamilyRows {
  const [listed, setListed] = useState<{
    readonly parent: IdChat | undefined;
    readonly rows: readonly ChatsRow[];
  }>({ parent: undefined, rows: [] });
  const known = listed.parent === parent;
  const rows =
    parent === undefined
      ? []
      : childRows(
          known ? listed.rows : [],
          live.filter((row) => row.parent === parent),
        );
  const changed = live
    .filter((row) => row.id === parent || rows.includes(row))
    .map((row) => `${row.id}:${row.status ?? ""}:${row.title}`)
    .toSorted()
    .join(" ");

  // oxlint-disable-next-line nyte-code/no-direct-effect -- reads chats.list{parent} again each time the live snapshot shows the parent or one of its children start, settle or rename
  useEffect(() => {
    if (parent === undefined || list === undefined) return undefined;
    let current = true;
    list(parent).then(
      (answered) => {
        if (current) setListed({ parent, rows: answered });
      },
      () => undefined,
    );

    return () => {
      current = false;
    };
  }, [parent, list, changed]);

  return { rows, listed: known };
}

export function childRows(
  listed: readonly ChatsRow[],
  live: readonly ChatsRow[],
): readonly ChatsRow[] {
  const byId = new Map(listed.map((row) => [row.id, row]));

  for (const row of live) byId.set(row.id, row);

  return [...byId.values()].toSorted((a, b) => a.created_at.localeCompare(b.created_at));
}
