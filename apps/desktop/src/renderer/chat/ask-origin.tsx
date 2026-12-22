import { props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import type { ActivityRecord, ChatsRow, IdChat } from "@nyte-ai/sdk/server";
import { openAsks } from "@nyte-ai/sdk/view";
import type { OpenAsks } from "@nyte-ai/sdk/view";
import { Button } from "@nyte-ai/ui/button";
import { srOnly } from "@nyte-ai/ui/styles/a11y.stylex";
import { proseStyles } from "@nyte-ai/ui/markdown";

export interface AskOrigin {
  readonly title: string;
  readonly open: () => void;
}

export interface DockAsks extends OpenAsks {
  readonly origin: (record: ActivityRecord) => AskOrigin | undefined;
}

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
