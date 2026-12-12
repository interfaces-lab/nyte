import { createContext, use, useState } from "react";
import type { ReactNode } from "react";
import { useChildRows, useConnectionState, useTerminalsFeed } from "@nyte-ai/sdk/react";
import type { ActivityRecord, ChatsRow, IdChat, IdRun } from "@nyte-ai/sdk/server";
import { describeChildren, describeJobs, taskEnded } from "@nyte-ai/sdk/view";
import type { ChildTask, JobTask } from "@nyte-ai/sdk/view";
import { describeError } from "../computers/connection.ts";
import { useConnection, useHost, useHostStatus } from "../computers/host-context.tsx";
import { hostUnavailableReason } from "../computers/host-status.ts";
import { useServerFeeds } from "../inbox/server-feeds.tsx";
import { haptic } from "../ui/haptics.ts";
import { toast } from "../ui/toast.tsx";

/** The subagents and background jobs of the chat a screen shows. */
export interface ChatTasks {
  readonly chat: IdChat;
  readonly agents: readonly ChildTask[];
  readonly jobs: readonly JobTask[];
  /** The server isn't live, so work in progress is only as last seen. */
  readonly frozen: boolean;
}

const NO_ROWS: readonly ChatsRow[] = [];
const NO_RECORDS: readonly ActivityRecord[] = [];

/**
 * The chats `chat`'s agents started, from the live chat list and `chats.list{parent}`, each in the
 * state its own row says; one waiting on an ask in `activity.watch` waits on the owner.
 */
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
  const live =
    feeds.chats.status === "ready"
      ? [...(feeds.chats.data.pinned ?? []), ...feeds.chats.data.chats]
      : NO_ROWS;
  const records = useRecords();
  const blocked = new Set(
    records.flatMap((record) =>
      record.state === "blocked" && record.chat !== undefined ? [record.chat] : [],
    ),
  );

  return {
    agents: describeChildren(useChildRows(live, chat, list), blocked),
    frozen: useConnectionState(connection).kind !== "open",
  };
}

function useRecords(): readonly ActivityRecord[] {
  const activity = useServerFeeds().activity;

  return activity.status === "ready" ? activity.data.records : NO_RECORDS;
}

const Tasks = createContext<ChatTasks | undefined>(undefined);

/**
 * Watches the chat's subagents and its terminals once for every part of its screen: the agent
 * rows, the dock's pills, the subagent bar and the job reports.
 */
export function ChatTasksProvider({ chat, children }: { chat: IdChat; children: ReactNode }) {
  const connection = useConnection();
  const { agents, frozen } = useChildTasks(chat);
  const terminals = useTerminalsFeed(connection, chat);
  const jobs = describeJobs(
    useRecords(),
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

/** Whether a subagent or a background job still goes, so the dock shows its pills. */
export function tasksGoing(tasks: ChatTasks): boolean {
  return (
    tasks.jobs.some((job) => job.live) || tasks.agents.some((agent) => !taskEnded(agent.state))
  );
}

/**
 * Stops a chat's run with `runs.stop`, or says why it can't while the server is out of reach.
 * `stopping` names the run asked to stop until its chat's next render shows it ended.
 */
export function useStopRun(): {
  readonly stopping: IdRun | undefined;
  readonly stop: (chat: IdChat, run: IdRun) => void;
} {
  const connection = useConnection();
  const away = hostUnavailableReason(useHostStatus().status, useHost().host.name);
  const [stopping, setStopping] = useState<IdRun>();

  return {
    stopping,
    stop: (chat, run) => {
      if (away !== undefined) {
        haptic("error");
        toast.error("Couldn't stop", away);

        return;
      }

      haptic("medium");
      setStopping(run);
      connection.call("runs.stop", { chat, run }).catch((cause: unknown) => {
        setStopping(undefined);
        toast.error("Couldn't stop", describeError(cause));
      });
    },
  };
}
