import type { Connection } from "@nyte-ai/sdk/connect";
import type { ChatsListChange, ChatsRow } from "@nyte-ai/sdk/server";
import { useEffect, useState } from "react";
import type { FeedState } from "../feeds/use-feed.ts";

/** Root chats the sidebar holds, and how to ask the server for older ones. */
export interface ChatPages {
  readonly rows: readonly ChatsRow[] | undefined;
  /** The server has older chats than these. */
  readonly more: boolean;
  /** Asks for the next older chats; does nothing while a request is on its way. */
  readonly loadMore: () => void;
}

const WATCH_STEP = 50;

const WATCH_MAX = 1000;

/** Grows the `chats.watch` limit a step at a time, once the rows for the current one are in. */
export function useWatchLimit(): {
  readonly limit: number;
  readonly loadMore: (feed: FeedState<ChatsListChange & { readonly limit: number }>) => void;
} {
  const [limit, setLimit] = useState(WATCH_STEP);

  return {
    limit,
    loadMore: (feed) => {
      if (feed.status !== "ready" || feed.data.limit !== limit || feed.data.more !== true) return;
      setLimit(Math.min(WATCH_MAX, limit + WATCH_STEP));
    },
  };
}

interface ArchivedPages {
  readonly key: string;
  readonly rows: readonly ChatsRow[];
  readonly more: boolean;
  readonly pages: number;
}

async function readArchived(connection: Connection, pages: number): Promise<ArchivedPages> {
  const rows: ChatsRow[] = [];
  let more = true;

  for (let page = 0; page < pages && more; page += 1) {
    const last = rows.at(-1);
    const result = await connection.call("chats.list", {
      archived: true,
      ...(last === undefined ? {} : { before: { sequence: last.sequence, chat: last.id } }),
    });
    rows.push(...result.chats);
    more = result.more === true;
  }

  return { key: "", rows, more, pages };
}

/**
 * The archived chats, a page of `chats.list` at a time, read while `enabled`. `revision` changes
 * when a chat may have been archived or brought back; the pages read so far are read again.
 */
export function useArchivedChats(
  connection: Connection,
  enabled: boolean,
  revision: string,
): ChatPages {
  const key = enabled ? revision : undefined;
  const [pages, setPages] = useState(1);
  const [held, setHeld] = useState<ArchivedPages | undefined>();

  // oxlint-disable-next-line nyte-code/no-direct-effect -- Reads archived chats from the server while the Archived filter is on.
  useEffect(() => {
    if (key === undefined) return undefined;
    let current = true;
    void readArchived(connection, pages)
      .then((read) => {
        if (current) setHeld({ ...read, key });
      })
      .catch(() => undefined);

    return () => {
      current = false;
    };
  }, [connection, key, pages]);

  if (!enabled) return { rows: undefined, more: false, loadMore: () => undefined };

  return {
    rows: held?.rows,
    more: held?.more === true,
    loadMore: () => {
      if (held === undefined || held.key !== key || held.pages !== pages || !held.more) return;
      setPages(pages + 1);
    },
  };
}
