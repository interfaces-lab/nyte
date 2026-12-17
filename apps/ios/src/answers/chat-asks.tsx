import { createContext, use } from "react";
import type { ReactNode } from "react";
import { useQuestionDock } from "@nyte-ai/sdk/react";
import type { QuestionDock } from "@nyte-ai/sdk/react";
import type { ActivityRecord, IdChat, Params } from "@nyte-ai/sdk/server";
import { openAsks } from "@nyte-ai/sdk/view";
import type { OpenAsks } from "@nyte-ai/sdk/view";
import { useChatPresentation } from "../chat/active-chat.tsx";
import { SUBAGENT_TITLE } from "../chat/agent-status.ts";
import { useChatTasks } from "../chat/chat-tasks.tsx";
import { describeError } from "../computers/connection.ts";
import { useServerFeeds } from "../inbox/server-feeds.tsx";
import { haptic } from "../ui/haptics.ts";

/** What the open chat waits on the owner for, and how its cards answer. */
export interface ChatAsks extends OpenAsks {
  /** The question card's state, shared with the composer that types its own answers. */
  readonly dock: QuestionDock | undefined;
  /** Answers a record with `activity.act`; rejects with words for the card. */
  readonly act: (params: Params<"activity.act">) => Promise<void>;
  /** The subagent that asks `record`, or undefined for the chat's own. */
  readonly origin: (record: ActivityRecord) => string | undefined;
  /** Why the server can't take an answer now, or undefined while it can. */
  readonly away: string | undefined;
}

const NO_RECORDS: readonly ActivityRecord[] = [];

const Asks = createContext<ChatAsks | undefined>(undefined);

/**
 * Reads the open chat's blocked records from `activity.watch` once for the transcript's cards and
 * the composer: its own, then those of the subagents it started that wait on the owner.
 */
export function ChatAsksProvider({ chat, children }: { chat: IdChat; children: ReactNode }) {
  const { connection, away } = useChatPresentation();
  const activity = useServerFeeds().activity;
  const records = activity.status === "ready" ? activity.data.records : NO_RECORDS;
  const agents = useChatTasks().agents.filter((agent) => agent.state === "waiting");
  const asks = openAsks(records, chat, new Set(agents.map((agent) => agent.id)));

  const act = async (params: Params<"activity.act">) => {
    try {
      await connection.call("activity.act", params);
    } catch (cause: unknown) {
      throw new Error(describeError(cause), { cause });
    }
  };

  const dock = useQuestionDock(asks.questions, act);

  const origin = (record: ActivityRecord) => {
    if (record.chat === undefined || record.chat === chat) return undefined;
    const title = agents.find((agent) => agent.id === record.chat)?.title ?? "";

    return title === "" ? SUBAGENT_TITLE : title;
  };

  return <Asks value={{ ...asks, dock, act, origin, away }}>{children}</Asks>;
}

export function useChatAsks(): ChatAsks {
  const asks = use(Asks);

  if (asks === undefined) throw new Error("A chat part needs a ChatAsksProvider.");

  return asks;
}

/** Answers through the question dock, with the haptic for how it went. */
export function answerFelt(move: Promise<{ readonly kind: string }>): void {
  void move.then((outcome) => {
    if (outcome.kind === "sent") haptic("success");

    if (outcome.kind === "failed") haptic("error");
  });
}
