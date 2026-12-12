import type { ReactElement } from "react";
import type { IdChat } from "@nyte-ai/sdk/server";
import { trayTasks } from "@nyte-ai/sdk/view";
import type { ChildTask, Task } from "@nyte-ai/sdk/view";
import type { TrayView } from "./tray-view.ts";
import { TaskTray, useStopTasks } from "./task-list.tsx";

export function listAgents(
  tasks: readonly Task[],
  cleared: ReadonlySet<string>,
): readonly ChildTask[] {
  return trayTasks(
    tasks.filter((task): task is ChildTask => task.kind === "child"),
    cleared,
  );
}

/**
 * The chats this chat's agents started. Picking one opens it in a tab next to its parent, as the
 * Terminals tray opens a job's terminal in the workbench, instead of showing it inside the tray.
 */
export function SubagentTray({
  parentSessionId,
  agents,
  view,
  onViewChange,
  onRelease,
  viewport,
  stopChat,
  openChat,
}: {
  readonly parentSessionId: IdChat;
  readonly agents: readonly ChildTask[];
  readonly view: TrayView;
  readonly onViewChange: (view: TrayView) => void;
  readonly onRelease: () => void;
  readonly viewport: HTMLElement | null;
  readonly stopChat: (chat: IdChat) => Promise<void>;
  readonly openChat: (chat: IdChat) => void;
}): ReactElement {
  const stop = useStopTasks(stopChat);

  return (
    <TaskTray
      parent={parentSessionId}
      icon="agent"
      title="Agents"
      noun={{ one: "agent", many: "agents" }}
      tasks={agents}
      label={(agent) => agent.title}
      stop={stop}
      open={view.kind === "agents"}
      viewport={viewport}
      onOpen={() => onViewChange({ kind: "agents", openedOver: agents.map((agent) => agent.id) })}
      onClose={() => onViewChange({ kind: "closed" })}
      onPick={(agent) => {
        onViewChange({ kind: "closed" });
        openChat(agent.id);
      }}
      onRelease={onRelease}
    />
  );
}
