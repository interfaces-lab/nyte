import type { Connection } from "@nyte-ai/sdk/connect";
import { ServerError } from "@nyte-ai/sdk/server";
import type { IdChat } from "@nyte-ai/sdk/server";
import type { ReactElement } from "react";
import { terminalHost } from "../../terminal/terminal-host.ts";
import { openJobTerminal } from "../../terminal/terminal-tabs.ts";
import { JobOutput } from "./job-output.tsx";
import { stopTask, trayTasks } from "@nyte-ai/sdk/view";
import type { JobTask, Task } from "@nyte-ai/sdk/view";
import type { TrayView } from "./tray-view.ts";
import { TaskTray, useStopTasks } from "./task-list.tsx";

export function listTerminals(
  tasks: readonly Task[],
  cleared: ReadonlySet<string>,
): readonly JobTask[] {
  return trayTasks(
    tasks.filter((task): task is JobTask => task.kind === "job"),
    cleared,
  );
}

export function BackgroundWork({
  connection,
  chatId,
  folder,
  terminals,
  view,
  onViewChange,
  onRelease,
  viewport,
}: {
  readonly connection: Connection;
  readonly chatId: IdChat;
  readonly folder: string | undefined;
  readonly terminals: readonly JobTask[];
  readonly view: TrayView;
  readonly onViewChange: (view: TrayView) => void;
  readonly onRelease: () => void;
  readonly viewport: HTMLElement | null;
}): ReactElement {
  const stop = useStopTasks(async (id: string): Promise<void> => {
    const job = terminals.find((terminal) => terminal.id === id);

    if (job === undefined) return;
    await stopTask(connection, job).catch((cause: unknown) => {
      if (!(cause instanceof ServerError && cause.code === "conflict")) throw cause;
    });
  });
  const shown = view.kind === "job" ? terminals.find((job) => job.id === view.job) : undefined;

  return (
    <TaskTray
      parent={chatId}
      icon="console"
      title="Terminals"
      noun={{ one: "terminal", many: "terminals" }}
      tasks={terminals}
      label={(terminal) => terminal.title}
      stop={stop}
      open={view.kind === "terminals" || view.kind === "job"}
      detail={
        shown === undefined
          ? undefined
          : {
              id: shown.id,
              title: shown.title,
              actions: null,
              content: (
                <JobOutput
                  key={shown.id}
                  connection={connection}
                  terminal={shown.terminal}
                  fallback={shown.exit ?? shown.note}
                />
              ),
            }
      }
      viewport={viewport}
      onOpen={() =>
        onViewChange({ kind: "terminals", openedOver: terminals.map((terminal) => terminal.id) })
      }
      onClose={() => onViewChange({ kind: "closed" })}
      onPick={(terminal) => {
        if (folder === undefined || terminal.terminal === undefined) {
          onViewChange({ kind: "job", job: terminal.id });

          return;
        }

        openJobTerminal(folder, terminalHost(connection), {
          terminal: terminal.id,
          title: terminal.title,
        });
        onViewChange({ kind: "closed" });
      }}
      onRelease={onRelease}
    />
  );
}
