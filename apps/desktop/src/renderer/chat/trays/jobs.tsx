import type { Connection } from "@nyte-ai/sdk/connect";
import { ServerError } from "@nyte-ai/sdk/server";
import type { IdChat } from "@nyte-ai/sdk/server";
import type { ReactElement } from "react";
import { terminalHost } from "../../terminal/terminal-host.ts";
import { openJobTerminal } from "../../terminal/terminal-tabs.ts";
import { JobOutput } from "./job-output.tsx";
import { trayTasks } from "@nyte-ai/sdk/view";
import type { JobTask, Task } from "@nyte-ai/sdk/view";
import type { TrayView } from "./tray-view.ts";
import { TaskTray, useStopTasks } from "./task-list.tsx";

type StopOutcome = { readonly kind: "stopped" } | { readonly kind: "missing" };

export function listTerminals(
  tasks: readonly Task[],
  cleared: ReadonlySet<string>,
): readonly JobTask[] {
  return trayTasks(
    tasks.filter((task): task is JobTask => task.kind === "job"),
    cleared,
  );
}

/**
 * The chat's background jobs. Picking one shows its terminal in the folder's workbench. A chat
 * without a folder has no workbench, and a job without a terminal has nothing to show there, so
 * those show the job's output here.
 */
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
  const stop = useStopTasks(async (job: string): Promise<StopOutcome> => {
    try {
      await connection.call("activity.act", { id: job, action: "stop" });

      return { kind: "stopped" };
    } catch (cause: unknown) {
      if (
        cause instanceof ServerError &&
        (cause.code === "not_found" || cause.code === "conflict")
      ) {
        return { kind: "missing" };
      }
      throw cause;
    }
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
      notice={
        stop.outcomes?.some((outcome) => outcome.kind === "missing") === true
          ? "The server no longer has this job."
          : undefined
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
