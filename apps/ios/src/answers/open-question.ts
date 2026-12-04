import { openQuestions } from "@nyte-ai/plugin/question/schema";
import { sessionMark } from "@nyte-ai/plugin/client/presentation";
import type { SessionId, SessionInfo } from "@nyte-ai/sdk";
import type { HeadView } from "@nyte-ai/sdk/client";
import { useHost } from "../computers/host-context.tsx";
import { useChat } from "../computers/live.ts";

export type OpenQuestion = ReturnType<typeof openQuestions>[number];

/** A question waiting on the person, in this chat or in one of its subagents' chats. */
export interface AskedQuestion {
  readonly session: SessionId;
  /** The subagent that asks, or undefined for the chat's own question. */
  readonly origin: string | undefined;
  readonly question: OpenQuestion;
}

/** The chat's own open question first, then the first waiting subagent's. */
export function useOpenQuestion(
  session: SessionId,
  view: HeadView | undefined,
  children: readonly SessionInfo[],
): AskedQuestion | undefined {
  const asking = children.find((child) => sessionMark(child) === "waiting");
  const askingView = useChat(useHost().client, asking?.id, undefined)?.view;
  const own = view === undefined ? undefined : openQuestions(view)[0];

  if (own !== undefined) return { session, origin: undefined, question: own };

  const childQuestion = askingView === undefined ? undefined : openQuestions(askingView)[0];

  if (asking === undefined || childQuestion === undefined) return undefined;

  return { session: asking.id, origin: asking.name ?? "A subagent", question: childQuestion };
}
