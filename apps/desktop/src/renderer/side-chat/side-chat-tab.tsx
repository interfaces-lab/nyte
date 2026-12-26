import type { IdChat } from "@nyte-ai/sdk/server";
import type { ReactElement } from "react";
import { TaskMark } from "../shared/task-mark.tsx";
import { defineTabView } from "../workbench/tab-views.ts";
import "./side-chat-kind.ts";
import { focusSideChat } from "./side-chat-focus.ts";
import { SideChatPanel } from "./side-chat-panel.tsx";
import { useSideChatMark } from "./side-chats.ts";

function SideChatMark({ parent }: { readonly parent: IdChat }): ReactElement | null {
  const mark = useSideChatMark(parent);

  if (mark.working) return <TaskMark state="working" />;

  return mark.unread ? <TaskMark state="done" unread /> : null;
}

defineTabView({
  kind: "side",
  Panel: SideChatPanel,
  launch: { repeats: false, open: focusSideChat },
  Mark: ({ chat }) => (chat === undefined ? null : <SideChatMark key={chat} parent={chat} />),
});
