import { api } from "@nyte-ai/sdk/server";
import type { ChatsListChange } from "@nyte-ai/sdk/server";
import { keptGroup } from "../store/kept.ts";
import type { KeptStorage } from "../store/kept.ts";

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

function firstChats(list: WatchedChats, limit: number): WatchedChats {
  const roots = list.chats.filter((row) => row.parent === undefined);
  const below = list.chats.filter((row) => row.parent !== undefined);

  return {
    ...list,
    chats: [...roots.slice(0, limit), ...below],
    more: list.more === true || roots.length > limit,
    limit: Math.min(list.limit, limit),
  };
}

export function readKeptChats(storage: KeptStorage, limit: number): WatchedChats | undefined {
  const kept = lists.read(storage, LIST);

  return kept === undefined ? undefined : firstChats(kept, limit);
}

export function writeKeptChats(storage: KeptStorage, list: WatchedChats): boolean {
  return lists.write(storage, LIST, firstChats(list, KEPT_ROWS));
}
