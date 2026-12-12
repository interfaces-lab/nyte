import { createContext, use, useState } from "react";
import type { ReactNode } from "react";
import { useChildRows, useConnectionState, useTerminalsFeed } from "@nyte-ai/sdk/react";
import { ServerError } from "@nyte-ai/sdk/server";
import type { ActivityRecord, ChatsRow, ChatsRunView, IdChat, IdRun } from "@nyte-ai/sdk/server";
import {
  describeChildren,
  describeJobs,
  stopControl,
  stopParams,
  taskEnded,
} from "@nyte-ai/sdk/view";
import type { ChildTask, JobTask, StopAsked, StopControl } from "@nyte-ai/sdk/view";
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

/** Stop for one run, as the composer, the run sheet and the subagent bar offer it. */
export interface RunStop {
  /** What Stop does for `run` now. */
  readonly control: (run: Pick<ChatsRunView, "id" | "status">) => StopControl;
  readonly stop: (chat: IdChat, run: Pick<ChatsRunView, "id" | "status">) => void;
}

/**
 * Stops a chat's run with `runs.stop`, or says why it can't while the server is out of reach. A
 * run still stopping after 10 seconds reads unresponsive and the server answers conflict; the next
 * Stop forces it.
 */
export function useStopRun(): RunStop {
  const connection = useConnection();
  const away = hostUnavailableReason(useHostStatus().status, useHost().host.name);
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
      connection.call("runs.stop", stopParams(chat, run)).catch((cause: unknown) => {
        setAsked(undefined);

        if (kind === "stop" && cause instanceof ServerError && cause.code === "conflict") return;

        toast.error(
          kind === "force" ? "Couldn't force stop" : "Couldn't stop",
          describeError(cause),
        );
      });
    },
  };
}
