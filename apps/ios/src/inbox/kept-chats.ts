import { api } from "@nyte-ai/sdk/server";
import type { ChatsListChange } from "@nyte-ai/sdk/server";
import { keptGroup } from "../store/kept.ts";
import type { KeptStorage } from "../store/kept.ts";

/** The chats list as `chats.watch` sent it, with the number of root chats it asked for. */
export type WatchedChats = ChatsListChange & { readonly limit: number };

const KEPT_ROWS = 100;

const KEPT_CHATS_BYTES = 256 * 1024;

const FORMAT = 1;

const LIST = "list";

const lists = keptGroup<WatchedChats>({
  name: "chats",
  version: `${String(FORMAT)}:${String(api.revision)}`,
  limit: 1,
  maxBytes: KEPT_CHATS_BYTES,
});

/** The chats list kept from the last time the server sent it, cut to the `limit` the watch asks for now. */
export function readKeptChats(storage: KeptStorage, limit: number): WatchedChats | undefined {
  const kept = lists.read(storage, LIST);

  if (kept === undefined) return undefined;

  return {
    ...kept,
    chats: kept.chats.slice(0, limit),
    more: kept.more === true || kept.chats.length > limit,
    limit: Math.min(kept.limit, limit),
  };
}

/** Keeps the chats list the server sent, up to its first hundred chats. */
export function writeKeptChats(storage: KeptStorage, list: WatchedChats): boolean {
  const kept: WatchedChats =
    list.chats.length > KEPT_ROWS
      ? { ...list, chats: list.chats.slice(0, KEPT_ROWS), more: true, limit: KEPT_ROWS }
      : list;

  return lists.write(storage, LIST, kept);
}
