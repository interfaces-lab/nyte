import { create, props } from "@stylexjs/stylex";
import type { ReactElement, ReactNode } from "react";
import type { SessionId } from "@nyte-ai/sdk";
import { Button } from "@nyte-ai/ui/button";
import { childTitle, trayTasks } from "../../chats/index.ts";
import type { ChildTask, Task } from "../../chats/index.ts";
import { connection } from "../../data/connection.ts";
import { useCommitCount } from "../../lib/work-counts.ts";
import { windowTabs } from "../../tabs/window-tabs.ts";
import type { TrayView } from "../../window/index.ts";
import { TaskTray, useStopTasks } from "./task-list.tsx";

export type SubagentTrayView = Exclude<TrayView, { readonly kind: "terminals" }>;

const styles = create({
  detail: { display: "flex", flex: 1, minHeight: 0, overflow: "clip" },
});

export function listAgents(
  tasks: readonly Task[],
  cleared: ReadonlySet<string>,
): readonly ChildTask[] {
  return trayTasks(
    tasks.filter((task): task is ChildTask => task.kind === "child"),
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
  detail,
}: {
  readonly parentSessionId: SessionId;
  readonly agents: readonly ChildTask[];
  readonly view: SubagentTrayView;
  readonly onViewChange: (view: SubagentTrayView) => void;
  readonly onRelease: () => void;
  readonly viewport: HTMLElement | null;
  readonly detail: ReactNode;
}): ReactElement {
  useCommitCount("render:agents-tray");
  const stop = useStopTasks((sessionId: SessionId) => connection().session(sessionId).stop());

  return (
    <TaskTray
      parent={parentSessionId}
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
              id: view.sessionId,
              title:
                agents.find((agent) => agent.id === view.sessionId)?.title ?? childTitle(undefined),
              actions: (
                <Button
                  iconOnly
                  icon="expand"
                  aria-label="Open as full chat"
                  onClick={() => {
                    onViewChange({ kind: "closed" });
                    windowTabs.openChat(view.sessionId, "next-to-parent");
                  }}
                />
              ),
              content: <div {...props(styles.detail)}>{detail}</div>,
            }
          : undefined
      }
      viewport={viewport}
      onOpen={() => onViewChange({ kind: "list", openedOver: agents.map((agent) => agent.id) })}
      onClose={() => onViewChange({ kind: "closed" })}
      onPick={(agent) => onViewChange({ kind: "detail", sessionId: agent.id })}
      onRelease={onRelease}
    />
  );
}
