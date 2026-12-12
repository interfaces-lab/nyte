import { useEffect, useState } from "react";
import type { ChatsRow, IdChat } from "../server/client.ts";

/**
 * A parent's child chats, oldest first. `live` is the `chats.watch` snapshot, which carries a
 * child only while its run goes; `list` reads `chats.list{parent}`, which carries every child,
 * settled ones included. It lists them once and again whenever a child starts, settles or is
 * renamed in the live snapshot, and the live row wins over the listed one.
 */
export function useChildRows(
  live: readonly ChatsRow[],
  parent: IdChat | undefined,
  list: ((parent: IdChat) => Promise<readonly ChatsRow[]>) | undefined,
): readonly ChatsRow[] {
  const going = parent === undefined ? [] : live.filter((row) => row.parent === parent);
  const changed = going.map((row) => `${row.id}:${row.status ?? ""}:${row.title}`).join(" ");
  const [listed, setListed] = useState<{
    readonly parent: IdChat | undefined;
    readonly rows: readonly ChatsRow[];
  }>({ parent: undefined, rows: [] });

  // oxlint-disable-next-line nyte-code/no-direct-effect -- reads chats.list{parent} again each time the live snapshot shows a child start, settle or rename
  useEffect(() => {
    if (parent === undefined || list === undefined) return undefined;
    let current = true;
    list(parent).then(
      (rows) => {
        if (current) setListed({ parent, rows });
      },
      () => undefined,
    );

    return () => {
      current = false;
    };
  }, [parent, list, changed]);

  return childRows(listed.parent === parent ? listed.rows : [], going);
}

/** The listed children with the live rows laid over them, oldest first. */
export function childRows(
  listed: readonly ChatsRow[],
  live: readonly ChatsRow[],
): readonly ChatsRow[] {
  const byId = new Map(listed.map((row) => [row.id, row]));

  for (const row of live) byId.set(row.id, row);

  return [...byId.values()].toSorted((a, b) => a.created_at.localeCompare(b.created_at));
}
