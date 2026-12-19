import { createContext, use, useState } from "react";
import type { ReactNode } from "react";
import { useChildRows, useTerminalsFeed } from "@nyte-ai/sdk/react";
import { ServerError } from "@nyte-ai/sdk/server";
import type { ActivityRecord, ChatsRow, ChatsRunView, IdChat, IdRun } from "@nyte-ai/sdk/server";
import {
  chatAsks,
  describeChildren,
  describeJobs,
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

/** The subagents and background jobs of the chat a screen shows. */
export interface ChatTasks {
  readonly chat: IdChat;
  readonly agents: readonly ChildTask[];
  readonly jobs: readonly JobTask[];
  /** The server isn't live, so work in progress is only as last seen. */
  readonly frozen: boolean;
}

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
    tasks.jobs.some((job) => !taskEnded(job.state)) ||
    tasks.agents.some((agent) => !taskEnded(agent.state))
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
 * message the stop takes back returns to the chat's draft. A run still stopping after 10 seconds
 * reads unresponsive and the server answers conflict, and the next Stop forces it.
 */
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
