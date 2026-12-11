import type { ChatsMark, ChatsRow, Params, Server } from "@nyte-ai/sdk/server";
import { useEffect, useEffectEvent, useState } from "react";
import type { ChatsSnapshot } from "./types.ts";

type Client = Pick<Server, "call">;

export function beforeChat(
  rows: readonly ChatsRow[],
  parent?: ChatsRow["parent"],
): ChatsMark | undefined {
  const last = rows.findLast((row) => row.parent === parent);
  return last === undefined ? undefined : { chat: last.id, sequence: last.sequence };
}

export function displayChats(
  recent: readonly ChatsRow[],
  pinned: readonly ChatsRow[] = [],
): readonly ChatsRow[] {
  if (pinned.length === 0) return recent;
  const rows = new Map(recent.map((row) => [row.id, row]));
  for (const row of pinned) rows.set(row.id, row);
  return [...rows.values()];
}

export async function readChatPages(
  client: Client,
  params: Params<"chats.list">,
  count: number,
  signal: AbortSignal,
  previous: readonly ChatsRow[] = [],
): Promise<ChatsSnapshot> {
  const rows = new Map(previous.map((row) => [row.id, row]));
  let before = beforeChat(previous, params.parent) ?? params.before;
  let more = false;
  for (let page = 0; page < count; page++) {
    const result = await client.call("chats.list", { ...params, before }, { signal });
    for (const row of result.chats) rows.set(row.id, row);
    before = beforeChat(result.chats, params.parent);
    more = result.more === true && before !== undefined;
    if (!more) break;
  }
  return { chats: [...rows.values()], more };
}

export function useChatPages(
  client: Client,
  params: Params<"chats.list">,
  count: number,
  revision = 0,
) {
  const [page, setPage] = useState<{ key: string; count: number; result?: ChatsSnapshot }>();
  const { archived, parent, query, before } = params;
  const chat = before?.chat;
  const sequence = before?.sequence;
  const key = JSON.stringify([archived, parent, query, chat, sequence, revision]);
  const current = page?.key === key ? page : undefined;
  const previousPage = useEffectEvent(() => current);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- cancel obsolete page reads when the live window or search changes.
  useEffect(() => {
    if (count === 0) return undefined;
    const controller = new AbortController();
    const cursor = chat !== undefined && sequence !== undefined ? { chat, sequence } : undefined;
    const previous = previousPage();
    const extra = previous?.result && count > previous.count ? previous : undefined;
    void readChatPages(
      client,
      { archived, parent, query, before: cursor },
      count - (extra?.count ?? 0),
      controller.signal,
      extra?.result?.chats,
    ).then(
      (result) => {
        if (!controller.signal.aborted) setPage({ key, count, result });
      },
      () => {
        if (!controller.signal.aborted) setPage({ key, count, result: previous?.result });
      },
    );
    return () => controller.abort();
  }, [client, archived, parent, query, chat, sequence, count, key]);

  return {
    loading: count > 0 && current?.count !== count,
    data: count > 0 ? current?.result : undefined,
  };
}
