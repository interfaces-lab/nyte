import { createContext, use, useState } from "react";
import type { ReactNode } from "react";
import { useChildRows, useTerminalsFeed } from "@nyte-ai/sdk/react";
import { ServerError } from "@nyte-ai/sdk/server";
import type { ActivityRecord, ChatsRow, ChatsRunView, IdChat, IdRun } from "@nyte-ai/sdk/server";
import {
  chatAsks,
  chatsWithJobs,
  describeChildren,
  describeJobs,
  describeSubagents,
  stopControl,
  releaseWithdrawn,
  stopRun,
  stopTask,
  taskEnded,
} from "@nyte-ai/sdk/view";
import type { ChildTask, JobTask, StopAsked, StopControl, Task } from "@nyte-ai/sdk/view";
import { describeError } from "../computers/connection.ts";
import { useConnection, useHost, useHostLive } from "../computers/host-context.tsx";
import { takeBack } from "../composer/draft-records.ts";
import { useServerFeeds } from "../inbox/server-feeds.tsx";
import { haptic } from "../ui/haptics.ts";
import { toast } from "../ui/toast.tsx";
import type { AgentTask } from "./agent-status.ts";

export interface ChatTasks {
  readonly chat: IdChat;
  readonly agents: readonly AgentTask[];
  readonly jobs: readonly JobTask[];
  readonly frozen: boolean;
}

const NO_RECORDS: readonly ActivityRecord[] = [];

export function useChildTasks(chat: IdChat): {
  readonly agents: readonly ChildTask[];
  readonly frozen: boolean;
} {
  const connection = useConnection();
  const feeds = useServerFeeds();
  const [list] = useState(
    () =>
      async (parent: IdChat): Promise<readonly ChatsRow[]> =>
        (await connection.call("chats.list", { parent })).chats,
  );
  const records = useRecords();
  const rows = useChildRows(feeds.listed, chat, list);

  return {
    agents: describeChildren(rows, new Set(chatAsks(records).keys()), chatsWithJobs(records)),
    frozen: !useHostLive(),
  };
}

function useRecords(): readonly ActivityRecord[] {
  const activity = useServerFeeds().activity;

  return activity.status === "ready" ? activity.data.records : NO_RECORDS;
}

const Tasks = createContext<ChatTasks | undefined>(undefined);

export function ChatTasksProvider({ chat, children }: { chat: IdChat; children: ReactNode }) {
  const connection = useConnection();
  const { agents: childTasks, frozen } = useChildTasks(chat);
  const records = useRecords();
  const agents = [...childTasks, ...describeSubagents(records, chat)];
  const terminals = useTerminalsFeed(connection, chat);
  const jobs = describeJobs(
    records,
    terminals.status === "ready" ? terminals.data.terminals : undefined,
    chat,
  );

  return <Tasks value={{ chat, agents, jobs, frozen }}>{children}</Tasks>;
}

export function useChatTasks(): ChatTasks {
  const tasks = use(Tasks);

  if (tasks === undefined) throw new Error("A chat part needs a ChatTasksProvider.");

  return tasks;
}

export function tasksGoing(tasks: ChatTasks): boolean {
  return (
    tasks.jobs.some((job) => !taskEnded(job.state)) ||
    tasks.agents.some((agent) => !taskEnded(agent.state))
  );
}

export interface TaskStop {
  readonly stopping: ReadonlySet<string>;
  readonly stop: (tasks: readonly Task[]) => void;
}

export function useStopTasks(): TaskStop {
  const connection = useConnection();
  const [stopping, setStopping] = useState<ReadonlySet<string>>(new Set());

  return {
    stopping,
    stop: (tasks) => {
      haptic("medium");
      setStopping((current) => new Set([...current, ...tasks.map((task) => task.id)]));
      for (const task of tasks) {
        stopTask(connection, task)
          .catch((cause: unknown) =>
            toast.error(`Couldn't stop ${task.title}`, describeError(cause)),
          )
          .finally(() =>
            setStopping((current) => new Set([...current].filter((id) => id !== task.id))),
          );
      }
    },
  };
}

export interface RunStop {
  readonly control: (run: Pick<ChatsRunView, "id" | "status">) => StopControl;
  readonly stop: (chat: IdChat, run: Pick<ChatsRunView, "id" | "status">) => void;
}

export function useStopRun(): RunStop {
  const connection = useConnection();
  const records = useHost().store.data;
  const [asked, setAsked] = useState<{ readonly run: IdRun; readonly kind: StopAsked }>();
  const control = (run: Pick<ChatsRunView, "id" | "status">) =>
    stopControl(run, asked?.run === run.id ? asked.kind : undefined);

  return {
    control,
    stop: (chat, run) => {
      const kind = control(run);

      if (kind === "stopping") return;

      haptic(kind === "force" ? "rigid" : "medium");
      setAsked({ run: run.id, kind });
      stopRun(connection, chat, run).then(
        (withdrawn) => {
          takeBack(connection, records, chat, withdrawn);
          releaseWithdrawn(connection, chat, withdrawn);
        },
        (cause: unknown) => {
          setAsked(undefined);

          if (kind === "stop" && cause instanceof ServerError && cause.code === "conflict") return;

          toast.error(
            kind === "force" ? "Couldn't force stop" : "Couldn't stop",
            describeError(cause),
          );
        },
      );
    },
  };
}
