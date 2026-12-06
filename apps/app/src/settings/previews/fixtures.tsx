import type { TaskState } from "@nyte-ai/plugin/client/presentation";
import { asId } from "@nyte-ai/schema";
import { props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import { WorkspaceRow } from "../../chat-list/lists.tsx";
import { SessionRowView } from "../../chat-list/rows.tsx";
import { chatListStyles } from "../../chat-list/chat-list.stylex.ts";
import { ChatCardGroup } from "../../components/chat-card.tsx";

const PREVIEW_NOW = Date.now();

const WORKSPACE = asId<"workspace">("preview");

export interface PreviewChat {
  readonly id: string;
  readonly name: string;
  readonly age: number;
  readonly mark: TaskState;
}

export function PreviewWorkspace({
  chats,
  selected,
}: {
  readonly chats: readonly PreviewChat[];
  readonly selected?: string;
}): ReactElement {
  return (
    <WorkspaceRow
      name="nyte"
      path="~/Developer/nyte"
      available
      active
      expanded
      onExpandedChange={() => undefined}
      onNewChat={undefined}
      onArchiveAll={undefined}
      onRemove={() => undefined}
    >
      <ChatCardGroup placement="row">
        <div {...props(chatListStyles.section)}>
          {chats.map((chat) => (
            <SessionRowView
              key={chat.id}
              session={{
                id: asId<"session">(chat.id),
                name: chat.name,
                parent: null,
                call: null,
                workspace: WORKSPACE,
                pinned: false,
                archived: false,
                activation: { kind: "active" },
                heads: [
                  {
                    name: asId<"head">("main"),
                    tip: { kind: "commit", id: asId<"commit">(chat.id) },
                    stack: null,
                    execution: { kind: "idle", lastRun: null },
                    unread: false,
                    background: { working: 0, waiting: 0 },
                  },
                ],
                createdAt: PREVIEW_NOW - chat.age,
                lastActivityAt: PREVIEW_NOW - chat.age,
              }}
              selected={chat.id === selected}
              draggable={false}
              unreachable={false}
              showUpdated
              mark={chat.mark}
              unread={false}
              ask={undefined}
            />
          ))}
        </div>
      </ChatCardGroup>
    </WorkspaceRow>
  );
}
