import type { Connection } from "@nyte-ai/sdk/connect";
import { nextDraft } from "@nyte-ai/sdk/view";
import { composerDrafts } from "../composer/drafts.ts";
import type { DraftOwner } from "../composer/drafts.ts";
import { NO_CHAT } from "../shared/add-to-chat.ts";
import type { DockMemory } from "./chat-dock-state.ts";

/** The chat dock, as what sends to it sees it. */
export interface SendDock {
  readonly dock: Pick<DockMemory, "open" | "shows">;
  readonly show: () => void;
}

function addToDraft(draft: string, folder: string, text: string): void {
  const owner: DraftOwner = `tab:${draft}`;

  if (composerDrafts.start(owner).folder === undefined) composerDrafts.choose(owner, { folder });
  composerDrafts.update(owner, (current) => {
    const typed = current.composer.document.text;
    const next = typed.trim() === "" ? text : `${typed.trimEnd()}\n\n${text}`;

    return nextDraft(current, {
      kind: "typed",
      document: { text: next, selectionStart: next.length, selectionEnd: next.length },
    });
  });
}

/** Sends to the docked chat. A new chat has nothing to send to yet, so it gets the text in its composer, and the answer is false. */
export async function sendToDock(
  {
    connection,
    folder,
    chat,
  }: {
    readonly connection: Pick<Connection, "call">;
    readonly folder: string;
    readonly chat: SendDock;
  },
  text: string,
): Promise<boolean> {
  const { shows } = chat.dock;

  if (shows.kind === "list") throw new Error(NO_CHAT);
  if (shows.kind === "draft") {
    addToDraft(shows.draft, folder, text);
    chat.show();

    return false;
  }
  await connection.call("chats.send", {
    chat: shows.chat,
    id: `entry_${crypto.randomUUID()}`,
    text,
  });

  return true;
}
