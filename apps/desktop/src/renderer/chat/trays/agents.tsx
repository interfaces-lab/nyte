import type { ReactElement } from "react";
import type { IdChat } from "@nyte-ai/sdk/server";
import { trayTasks } from "@nyte-ai/sdk/view";
import type { ChildTask, SubagentTask, Task } from "@nyte-ai/sdk/view";
import type { TrayView } from "./tray-view.ts";
import { TaskTray, useStopTasks } from "./task-list.tsx";

export type AgentTask = ChildTask | SubagentTask;

export function listAgents(
  tasks: readonly Task[],
  cleared: ReadonlySet<string>,
): readonly AgentTask[] {
  return trayTasks(
    tasks.filter((task): task is AgentTask => task.kind !== "job"),
    cleared,
  );
}

export function SubagentTray({
  parentSessionId,
  agents,
  view,
  onViewChange,
  onRelease,
  viewport,
  stopAgent,
  openChat,
}: {
  readonly parentSessionId: IdChat;
  readonly agents: readonly AgentTask[];
  readonly view: TrayView;
  readonly onViewChange: (view: TrayView) => void;
  readonly onRelease: () => void;
  readonly viewport: HTMLElement | null;
  readonly stopAgent: (id: AgentTask["id"]) => Promise<void>;
  readonly openChat: (chat: IdChat) => void;
}): ReactElement {
  const stop = useStopTasks(stopAgent);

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
      opens={(agent) => agent.kind === "child"}
      onPick={(agent) => {
        if (agent.kind !== "child") return;
        onViewChange({ kind: "closed" });
        openChat(agent.id);
      }}
      onRelease={onRelease}
    />
  );
}
