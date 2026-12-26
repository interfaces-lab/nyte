import type { IdChat } from "@nyte-ai/sdk/server";
import type { BringEnd, ChangesHere } from "../../shared/hosts-contract.ts";
import { useRead } from "../workbench/git.ts";
import { hostsBridge, shownHost } from "../lib/hosts-bridge.ts";

/** Uncommitted work on this machine in the repository a new chat on another host starts in. */
export function useChangesHere(folder: string | undefined): ChangesHere | undefined {
  const bridge = hostsBridge();
  const read = useRead(
    bridge === undefined || shownHost() === null || folder === undefined
      ? undefined
      : `changes-here:${folder}`,
    async () => (folder === undefined ? null : ((await bridge?.changesHere(folder)) ?? null)),
    folder,
  );

  return read.data ?? undefined;
}

const brought = new Map<IdChat, Promise<BringEnd>>();

/** Opens the work once per chat, so sending a failed first message again finds it there. */
export function bringChanges(input: {
  readonly chat: IdChat;
  readonly from: string;
  readonly to: string;
}): Promise<BringEnd> {
  const known = brought.get(input.chat);

  if (known !== undefined) return known;
  const bridge = hostsBridge();
  const bringing =
    bridge === undefined
      ? Promise.reject(new Error("Only the Nyte app can bring changes from this computer."))
      : bridge.bring(input);

  brought.set(input.chat, bringing);
  bringing.catch(() => brought.delete(input.chat));

  return bringing;
}
