import { useEffect, useRef, useState } from "react";
import type { Connection } from "@nyte-ai/sdk/connect";
import type { ChatsRow } from "@nyte-ai/sdk/server";
import { useMountEffect } from "../ui/use-mount-effect.ts";

const DEBOUNCE_MS = 250;

/** The Search tab's field: the text the list asks for, a moment after typing stops. */
export interface InboxSearch {
  readonly query: string;
  readonly type: (text: string) => void;
  readonly cancel: () => void;
}

export function useInboxSearch(): InboxSearch {
  const [query, setQuery] = useState("");
  const pending = useRef<ReturnType<typeof setTimeout>>(undefined);

  useMountEffect(() => () => clearTimeout(pending.current));

  return {
    query,
    type: (text) => {
      clearTimeout(pending.current);
      pending.current = setTimeout(() => setQuery(text.trim()), DEBOUNCE_MS);
    },
    cancel: () => {
      clearTimeout(pending.current);
      setQuery("");
    },
  };
}

/** The server's answer to a search so far, and how to ask for the next page. */
export interface ChatMatches {
  /** `undefined` until the first page for this query is in. */
  readonly rows: readonly ChatsRow[] | undefined;
  readonly more: boolean;
  readonly loading: boolean;
  readonly loadMore: () => void;
}

interface Found {
  readonly query: string;
  readonly pages: number;
  readonly rows: readonly ChatsRow[];
  readonly more: boolean;
}

/** Unarchived root chats whose titles match `query`, a page of `chats.list` at a time. */
export function useChatMatches(connection: Connection, query: string): ChatMatches {
  const [asked, setAsked] = useState({ query, pages: 1 });
  const pages = asked.query === query ? asked.pages : 1;
  const [found, setFound] = useState<Found>();

  // oxlint-disable-next-line nyte-code/no-direct-effect -- asks the server for the chats matching the search, again for each page
  useEffect(() => {
    if (query === "") return undefined;
    let current = true;
    void readMatches(connection, query, pages)
      .catch((): Found => ({ query, pages, rows: [], more: false }))
      .then((read) => {
        if (current) setFound(read);
      });

    return () => {
      current = false;
    };
  }, [connection, query, pages]);

  const held = query !== "" && found?.query === query ? found : undefined;

  return {
    rows: held?.rows,
    more: held?.more === true,
    loading: query !== "" && held?.pages !== pages,
    loadMore: () => {
      if (held?.pages === pages && held.more) setAsked({ query, pages: pages + 1 });
    },
  };
}

async function readMatches(connection: Connection, query: string, pages: number): Promise<Found> {
  const rows: ChatsRow[] = [];
  let more = true;

  for (let page = 0; page < pages && more; page += 1) {
    const last = rows.at(-1);
    const result = await connection.call("chats.list", {
      query,
      ...(last === undefined ? {} : { before: { sequence: last.sequence, chat: last.id } }),
    });
    rows.push(...result.chats);
    more = result.more === true;
  }

  return { query, pages, rows, more };
}
