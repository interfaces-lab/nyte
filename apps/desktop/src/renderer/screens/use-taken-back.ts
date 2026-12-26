import type { Connection } from "@nyte-ai/sdk/connect";
import type { ChatsRunView, ChatsWithdrawn, IdChat } from "@nyte-ai/sdk/server";
import { releaseWithdrawn, stopRun } from "@nyte-ai/sdk/view";
import { useEffectEvent, useLayoutEffect } from "react";
import { composerDrafts } from "../composer/drafts.ts";

/** Puts the messages stops take back in the chat's draft, and answers with how to stop a run. */
export function useTakenBack(
  connection: Connection,
  chat: IdChat,
  left: readonly ChatsWithdrawn[] | undefined,
): (run: ChatsRunView) => Promise<void> {
  const take = (messages: readonly ChatsWithdrawn[]): void => {
    if (messages.length > 0 && composerDrafts.takeBack(`chat:${chat}`, messages)) {
      releaseWithdrawn(connection, chat, messages);
    }
  };
  const takeLeft = useEffectEvent(() => take(left ?? []));

  // oxlint-disable-next-line nyte-code/no-direct-effect -- a message taken back while no window had the chat open goes into the draft, which lives outside React, before paint
  useLayoutEffect(() => {
    takeLeft();
  }, [left]);

  return async (run) => take(await stopRun(connection, chat, run));
}
