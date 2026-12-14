import { props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import type { ActivityRecord, ChatsRow, IdChat } from "@nyte-ai/sdk/server";
import { openAsks } from "@nyte-ai/sdk/view";
import type { OpenAsks } from "@nyte-ai/sdk/view";
import { Button } from "@nyte-ai/ui/button";
import { srOnly } from "@nyte-ai/ui/styles/a11y.stylex";
import { proseStyles } from "../shared/prose.stylex.ts";

/** The subagent whose ask its parent's dock shows, and how its chat opens. */
export interface AskOrigin {
  readonly title: string;
  readonly open: () => void;
}

/** What a chat's dock asks, and who asked each: undefined for the chat itself. */
export interface DockAsks extends OpenAsks {
  readonly origin: (record: ActivityRecord) => AskOrigin | undefined;
}

/**
 * The asks `chat` shows above its composer: its own, then those of `children`, the subagents it
 * started, so the owner answers them without leaving the parent. A side chat is the owner's own
 * and keeps its asks.
 */
export function dockAsks(
  records: readonly ActivityRecord[],
  chat: IdChat,
  children: readonly ChatsRow[],
  open: (child: ChatsRow) => void,
): DockAsks {
  const agents = children.filter((child) => child.side !== true);

  return {
    ...openAsks(records, chat, new Set(agents.map((child) => child.id))),
    origin: (record) => {
      const child = agents.find((row) => row.id === record.chat);

      return child === undefined ? undefined : { title: child.title, open: () => open(child) };
    },
  };
}

/** "Asked by ⟨agent⟩", the agent's title a link that opens its chat. */
export function AskedBy({ origin }: { readonly origin: AskOrigin }): ReactElement {
  return (
    <>
      Asked by{" "}
      <Button variant="link" type="button" onClick={origin.open}>
        <span {...props(srOnly)}>Open </span>
        <span {...props(proseStyles.webLink)}>{origin.title}</span>
        <span {...props(srOnly)}> chat</span>
      </Button>
    </>
  );
}
