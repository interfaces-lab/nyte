import { skipToken, useQuery } from "@tanstack/react-query";
import type { ChatsEntry, IdChat, IdEntry } from "@nyte-ai/sdk/server";
import { useConnection, useHost } from "../computers/host-context.tsx";

export function useWholeEntry(chat: IdChat, entry: IdEntry | undefined): ChatsEntry | undefined {
  const connection = useConnection();
  const host = useHost().host.id;

  return useQuery({
    queryKey: ["entries.read", host, chat, entry],
    queryFn:
      entry === undefined
        ? skipToken
        : async () => (await connection.call("entries.read", { chat, entry })).entry,
    staleTime: Number.POSITIVE_INFINITY,
  }).data;
}
