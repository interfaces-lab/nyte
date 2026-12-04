import { skipToken, useQuery } from "@tanstack/react-query";
import type { SessionId, SessionInfo } from "@nyte-ai/sdk";
import { useHost } from "../computers/host-context.tsx";
import { inboxRecord } from "../store/records.ts";

export interface ChatRow {
  /** The chat's row: its name, pin, parent, folder and heads. The Inbox's saved row stands in while the host is away. */
  readonly row: SessionInfo | undefined;
  readonly reload: () => void;
}

/**
 * A chat's row in the host's sessions table. It is read when the chat opens and again when a run
 * starts or ends, since a run may name the chat; `running` says which side of that the chat is on.
 */
export function useChatRow(session: SessionId | undefined, running = false): ChatRow {
  const { client, store } = useHost();

  const query = useQuery({
    queryKey: ["session-info", session, running],
    queryFn: session === undefined ? skipToken : () => client.session(session).info(),
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[1] === session ? previous : undefined,
  });

  const saved = inboxRecord.read(store.records)?.value.sessions.find((row) => row.id === session);

  return {
    row: query.data ?? saved,
    reload: () => void query.refetch(),
  };
}
