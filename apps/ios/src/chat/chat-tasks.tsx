import { createContext, use, useState } from "react";
import type { ReactNode } from "react";
import { useChildRows, useTerminalsFeed } from "@nyte-ai/sdk/react";
import { ServerError } from "@nyte-ai/sdk/server";
import type { ActivityRecord, ChatsRow, ChatsRunView, IdChat, IdRun } from "@nyte-ai/sdk/server";
import {
  chatAsks,
  describeChildren,
  describeJobs,
  describeSubagents,
  stopControl,
  stopParams,
  takenBack,
  taskEnded,
} from "@nyte-ai/sdk/view";
import type { ChildTask, JobTask, StopAsked, StopControl } from "@nyte-ai/sdk/view";
import { describeError } from "../computers/connection.ts";
import {
  useConnection,
  useHost,
  useHostLive,
  useHostUnavailable,
} from "../computers/host-context.tsx";
import { returnToDraft } from "../composer/drafts.ts";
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
  const live = feeds.listed;
  const blocked = new Set(chatAsks(useRecords()).keys());

  return {
    agents: describeChildren(useChildRows(live, chat, list), blocked),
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

export function useStopTask(): (task: string) => void {
  const connection = useConnection();

  return (task) => {
    connection
      .call("activity.act", { id: task, action: "stop" })
      .catch((cause: unknown) => toast.error("Couldn't stop", describeError(cause)));
  };
}

export interface RunStop {
  readonly control: (run: Pick<ChatsRunView, "id" | "status">) => StopControl;
  readonly stop: (chat: IdChat, run: Pick<ChatsRunView, "id" | "status">) => void;
}

export function useStopRun(): RunStop {
  const connection = useConnection();
  const records = useHost().store.data;
  const away = useHostUnavailable();
  const [asked, setAsked] = useState<{ readonly run: IdRun; readonly kind: StopAsked }>();
  const control = (run: Pick<ChatsRunView, "id" | "status">) =>
    stopControl(run, asked?.run === run.id ? asked.kind : undefined);

  return {
    control,
    stop: (chat, run) => {
      const kind = control(run);

      if (kind === "stopping") return;

      if (away !== undefined) {
        haptic("error");
        toast.error("Couldn't stop", away);

        return;
      }

      haptic(kind === "force" ? "rigid" : "medium");
      setAsked({ run: run.id, kind });
      connection.call("runs.stop", stopParams(chat, run)).then(
        (stopped) => {
          const back = takenBack(stopped);

          if (back !== undefined) returnToDraft(records, chat, back.text);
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
