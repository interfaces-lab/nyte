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
  return useFamilyRows(live, parent, list).rows.filter((row) => row.parent === parent);
}

/** A parent's agents and theirs, and whether the parent's listing has answered. */
export interface FamilyRows {
  readonly rows: readonly ChatsRow[];
  /** False until the first listing answers: until then a child with no row may just not be read yet. */
  readonly listed: boolean;
}

/**
 * {@linkcode useChildRows} for the whole family: the chats the parent's agents started, and
 * theirs when `list` reads `chats.list{parent, nested}`. One listing serves every card of the
 * parent's transcript. It is read again when the parent's own run starts or ends too, so a child
 * that came and went between two live snapshots still gets its row.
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
  const rows = parent === undefined ? [] : familyRows(known ? listed.rows : [], live, parent);
  const changed = live
    .filter((row) => row.id === parent || rows.includes(row))
    .map((row) => `${row.id}:${row.status ?? ""}:${row.title}`)
    .join(" ");

  // oxlint-disable-next-line nyte-code/no-direct-effect -- reads chats.list{parent} again each time the live snapshot shows the parent or one of its family start, settle or rename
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

/**
 * The listed family with its live rows laid over it, oldest first. A live row belongs when the
 * chat that started it is the parent or already in the family, so a subagent's own agent joins
 * though the listing was read before it started.
 */
export function familyRows(
  listed: readonly ChatsRow[],
  live: readonly ChatsRow[],
  parent: IdChat,
): readonly ChatsRow[] {
  const byId = new Map(listed.map((row) => [row.id, row]));
  const family = new Set<IdChat>([parent, ...byId.keys()]);

  for (let size = 0; size < family.size;) {
    size = family.size;
    for (const row of live) {
      if (row.parent !== undefined && family.has(row.parent)) {
        family.add(row.id);
        byId.set(row.id, row);
      }
    }
  }

  return [...byId.values()].toSorted((a, b) => a.created_at.localeCompare(b.created_at));
}
