import { create, props } from "@stylexjs/stylex";
import { useState } from "react";
import type { ReactElement, ReactNode } from "react";
import type { ChatsRow, IdChat } from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
import { taskStateForChat } from "../feeds/types.ts";
import { TaskTray, trayTasks, useStopTasks } from "./task-list.tsx";
import type { ChildTask, TrayTask } from "./task-list.tsx";

export const SUBAGENT_TITLE = "Subagent";

export type SubagentTrayView =
  | { readonly kind: "closed" }
  | { readonly kind: "list"; readonly openedOver: readonly IdChat[] }
  | { readonly kind: "detail"; readonly chatId: IdChat };

const styles = create({
  detail: { display: "flex", flex: 1, minHeight: 0, overflow: "clip" },
});

export function childTitle(
  chat: Pick<ChatsRow, "title"> | undefined,
  delegated: string | null = null,
): string {
  const trimmed = chat?.title.trim();

  if (trimmed !== undefined && trimmed.length > 0) return trimmed;

  return delegated ?? SUBAGENT_TITLE;
}

export function listAgents(
  tasks: readonly TrayTask[],
  cleared: ReadonlySet<string>,
): readonly ChildTask[] {
  return trayTasks(
    tasks.filter((task): task is ChildTask => task.kind === "child"),
    cleared,
  );
}

export function subagentTasks(
  chats: readonly ChatsRow[],
  parentChatId: IdChat | undefined,
  blockedChatIds?: ReadonlySet<IdChat>,
  cleared: ReadonlySet<string> = new Set(),
): readonly ChildTask[] {
  if (parentChatId === undefined) return [];

  const children: ChildTask[] = chats
    .filter((chat) => chat.parent === parentChatId && chat.archived !== true)
    .map((chat) => ({
      kind: "child",
      id: chat.id,
      title: childTitle(chat),
      state: taskStateForChat(chat, blockedChatIds),
      live:
        chat.status === "queued" ||
        chat.status === "running" ||
        chat.status === "stopping" ||
        chat.status === "unresponsive",
      unread: chat.unread === true,
    }));

  return trayTasks(children, cleared);
}

export function AgentsTray({
  parentChatId,
  chats,
  agents: agentsProp,
  blockedChatIds,
  view: controlledView,
  viewport = null,
  detail,
  onViewChange,
  onClear,
  onRelease,
  onSelectChat,
  onStopChat,
}: {
  readonly parentChatId: IdChat | undefined;
  readonly chats?: readonly ChatsRow[];
  readonly agents?: readonly ChildTask[];
  readonly blockedChatIds?: ReadonlySet<IdChat>;
  readonly view?: SubagentTrayView;
  readonly viewport?: HTMLElement | null;
  readonly detail?: ReactNode;
  readonly onViewChange?: (view: SubagentTrayView) => void;
  readonly onClear?: (ids: readonly IdChat[]) => void;
  readonly onRelease?: () => void;
  readonly onSelectChat: (chatId: IdChat) => void;
  readonly onStopChat: (chatId: IdChat) => Promise<void>;
}): ReactElement {
  const [uncontrolledView, setUncontrolledView] = useState<SubagentTrayView>({ kind: "closed" });
  const [cleared, setCleared] = useState<ReadonlySet<string>>(() => new Set());
  const view = controlledView ?? uncontrolledView;
  const setView = onViewChange ?? setUncontrolledView;

  const agents =
    agentsProp ??
    subagentTasks(chats ?? [], parentChatId, blockedChatIds, onClear ? new Set() : cleared);
  const stop = useStopTasks((chatId: IdChat) => onStopChat(chatId));

  const handleClear = (ids: readonly IdChat[]): void => {
    if (onClear !== undefined) {
      onClear(ids);

      return;
    }

    setCleared((current) => new Set([...current, ...ids]));
  };

  return (
    <TaskTray
      icon="agent"
      title="Agents"
      noun={{ one: "agent", many: "agents" }}
      tasks={agents}
      label={(agent) => agent.title}
      stop={stop}
      open={view.kind !== "closed"}
      detail={
        view.kind === "detail"
          ? {
              id: view.chatId,
              title:
                agents.find((agent) => agent.id === view.chatId)?.title ?? childTitle(undefined),
              actions: (
                <Button
                  iconOnly
                  icon="expand"
                  aria-label="Open as full chat"
                  onClick={() => {
                    setView({ kind: "closed" });
                    onSelectChat(view.chatId);
                  }}
                />
              ),
              content: <div {...props(styles.detail)}>{detail}</div>,
            }
          : undefined
      }
      viewport={viewport}
      onClear={handleClear}
      onOpen={() => setView({ kind: "list", openedOver: agents.map((agent) => agent.id) })}
      onClose={() => setView({ kind: "closed" })}
      onPick={(agent) => {
        if (detail !== undefined) {
          setView({ kind: "detail", chatId: agent.id });

          return;
        }

        setView({ kind: "closed" });
        onSelectChat(agent.id);
      }}
      onRelease={onRelease}
    />
  );
}

export { AgentsTray as SubagentTray };
