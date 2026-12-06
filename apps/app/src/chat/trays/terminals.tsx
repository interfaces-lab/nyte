import type { JobEnd, JobId, JobView, SessionId, StopOutcome } from "@nyte-ai/sdk";
import type { ReactElement } from "react";
import { trayTasks } from "../../chats/index.ts";
import type { JobTask, Task } from "../../chats/index.ts";
import { connection } from "../../data/connection.ts";
import { useSessionRow } from "../../data/session-rows.ts";
import type { TrayView } from "../../window/index.ts";
import { openJobOutput } from "../tools/job-output.ts";
import { TaskTray, useStopTasks } from "./task-list.tsx";

type TerminalsTrayView = Extract<TrayView, { readonly kind: "closed" | "terminals" }>;

type TerminalTask = JobTask & { readonly job: JobView };

export function listTerminals(
  tasks: readonly Task[],
  cleared: ReadonlySet<string>,
): readonly TerminalTask[] {
  return trayTasks(
    tasks.filter(
      (task): task is TerminalTask => task.kind === "job" && task.job?.foreground === false,
    ),
    cleared,
  );
}

export function BackgroundWork({
  sessionId,
  terminals,
  open,
  onViewChange,
  onRelease,
  viewport,
}: {
  readonly sessionId: SessionId;
  readonly terminals: readonly TerminalTask[];
  readonly open: boolean;
  readonly onViewChange: (view: TerminalsTrayView) => void;
  readonly onRelease: () => void;
  readonly viewport: HTMLElement | null;
}): ReactElement {
  const workspace = useSessionRow(sessionId, (session) => session.workspace) ?? undefined;

  const stop = useStopTasks((jobId: JobId): Promise<StopOutcome<JobEnd>> =>
    workspace === undefined
      ? Promise.resolve({ kind: "missing" })
      : connection().workspace(workspace).job(jobId).stop(),
  );

  return (
    <TaskTray
      parent={sessionId}
      icon="console"
      title="Terminals"
      noun={{ one: "terminal", many: "terminals" }}
      tasks={terminals}
      label={(terminal) => terminal.job.command}
      stop={stop}
      open={open}
      notice={
        stop.outcomes?.some((outcome) => outcome.kind === "missing") === true
          ? "The host no longer has this job."
          : undefined
      }
      viewport={viewport}
      onOpen={() =>
        onViewChange({ kind: "terminals", openedOver: terminals.map((terminal) => terminal.id) })
      }
      onClose={() => onViewChange({ kind: "closed" })}
      onPick={(terminal) => {
        openJobOutput(sessionId, terminal.job);
        onViewChange({ kind: "closed" });
      }}
      onRelease={onRelease}
    />
  );
}
