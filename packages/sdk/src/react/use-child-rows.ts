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
  return useFamilyRows(live, parent, list).rows;
}

/** The chats a parent's agents started and its side chats, and whether the parent's listing has answered. */
export interface FamilyRows {
  readonly rows: readonly ChatsRow[];
  /** False until the first listing answers: until then a child with no row may just not be read yet. */
  readonly listed: boolean;
}

/**
 * {@linkcode useChildRows} with whether the listing has answered. Only the parent has children:
 * a chat an agent started starts none of its own. One listing serves every card of the parent's
 * transcript. It is read again when the parent's own run starts or ends too, so a child that came
 * and went between two live snapshots still gets its row.
 */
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

/** The listed children with the live rows laid over them, oldest first. */
export function childRows(
  listed: readonly ChatsRow[],
  live: readonly ChatsRow[],
): readonly ChatsRow[] {
  const byId = new Map(listed.map((row) => [row.id, row]));

  for (const row of live) byId.set(row.id, row);

  return [...byId.values()].toSorted((a, b) => a.created_at.localeCompare(b.created_at));
}
