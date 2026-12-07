import { createContext, use, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { AppState } from "react-native";
import { useIsFocused } from "expo-router";
import { sessionTitle } from "@nyte-ai/plugin/client/presentation";
import type { CommitId, HeadName, SessionId, SessionInfo } from "@nyte-ai/sdk";
import type { HeadView } from "@nyte-ai/sdk/client";
import { useHost, useHostStatus } from "../computers/host-context.tsx";
import { hostUnavailableReason } from "../computers/host-status.ts";
import type { HostStatus, StatusCopy } from "../computers/host-status.ts";
import { useSessions } from "../computers/live.ts";
import { useOpenQuestion } from "../answers/open-question.ts";
import { useWaitingStart } from "../composer/waiting-starts.tsx";
import type { AskedQuestion } from "../answers/open-question.ts";
import { useChatActions } from "./chat-actions.ts";
import type { ChatActions } from "./chat-actions.ts";
import { seeWhileForeground } from "./seen.ts";
import { useChatRow } from "./use-chat-row.ts";
import { ChatFolder } from "./reply-links.tsx";
import { MAIN_HEAD, useChatView } from "./use-chat-view.ts";
import type { ChatView } from "./use-chat-view.ts";
import { useSend } from "./use-send.ts";
import type { ChatSend } from "./use-send.ts";

/** The chat a screen shows, with everything its parts draw and do. */
export interface ActiveChat {
  readonly session: SessionId;
  /** The head the person chose, or undefined for the main head. */
  readonly head: HeadName | undefined;
  readonly chooseHead: (head: HeadName) => void;
  readonly row: SessionInfo | undefined;
  readonly title: string;
  /** The name of the chat whose agent delegated this one; undefined in a chat the person owns. */
  readonly parent: { readonly id: SessionId; readonly name: string } | undefined;
  readonly chat: ChatView;
  /**
   * The chat's start while the host hasn't taken it: `waiting` until the host starts it, or
   * `refused` with why. Undefined for a chat the host has.
   */
  readonly start:
    | { readonly kind: "waiting" }
    | { readonly kind: "refused"; readonly message: string }
    | undefined;
  readonly children: readonly SessionInfo[];
  readonly question: AskedQuestion | undefined;
  readonly host: { readonly status: HostStatus; readonly copy: StatusCopy };
  /** Why the host can't act now, or undefined while it can. */
  readonly away: string | undefined;
  readonly send: ChatSend;
  readonly actions: ChatActions;
}

const ActiveChatContext = createContext<ActiveChat | undefined>(undefined);

export function useActiveChat(): ActiveChat {
  const chat = use(ActiveChatContext);

  if (chat === undefined) throw new Error("A chat part needs a ChatProvider.");

  return chat;
}

/** Opens a chat for the screen under it: its view, row, subagents, question and actions. */
export function ChatProvider({ session, children }: { session: SessionId; children: ReactNode }) {
  const host = useHost();
  const focused = useIsFocused();
  const [selectedHead, setSelectedHead] = useState<{
    readonly session: SessionId;
    readonly head: HeadName;
  }>();
  const head =
    selectedHead !== undefined && selectedHead.session === session ? selectedHead.head : undefined;
  const waiting = useWaitingStart(session);
  const chat = useChatView(session, head, waiting === undefined);
  const view = chat.view;

  const chatRow = useChatRow(
    waiting === undefined ? session : undefined,
    view !== undefined && view.execution.kind !== "idle",
  );

  const row = chatRow.row;
  const parentId = row === undefined || row.side === true ? undefined : (row.parent ?? undefined);
  const parentName = useChatRow(parentId).row?.name;
  const status = useHostStatus(chat.fresh);
  const away = hostUnavailableReason(status.status, host.host.name);
  const tip = view === undefined ? undefined : tipCommit(view);

  const subagents =
    useSessions(host.client, { parents: { kind: "children", session } })?.sessions ?? [];

  const question = useOpenQuestion(session, view, subagents);
  const send = useSend({ session, head, chat, workspace: row?.workspace, away });

  const actions = useChatActions({
    session,
    head,
    row,
    away,
    reloadRow: chatRow.reload,
  });

  // oxlint-disable-next-line nyte-code/no-direct-effect -- marks the current tip commit seen only on focus or tip changes, never per token
  useEffect(() => {
    if (!focused || tip === undefined) return;
    const targetHead = head ?? MAIN_HEAD;

    return seeWhileForeground({
      appState: AppState,
      tip,
      see: (commit) => host.client.session(session).head(targetHead).see(commit),
    });
  }, [focused, host.client, session, head, tip]);

  const value: ActiveChat = {
    session,
    head,
    chooseHead: (nextHead) => setSelectedHead({ session, head: nextHead }),
    row,
    title: row === undefined ? (waiting?.preview ?? "") : sessionTitle(row),
    parent:
      parentId === undefined ? undefined : { id: parentId, name: parentName ?? "Parent agent" },
    chat,
    start:
      waiting === undefined
        ? undefined
        : waiting.refused === undefined
          ? { kind: "waiting" }
          : { kind: "refused", message: waiting.refused },
    children: subagents,
    question,
    host: status,
    away,
    send,
    actions,
  };

  return (
    <ActiveChatContext value={value}>
      <ChatFolder value={row?.workspace}>{children}</ChatFolder>
    </ActiveChatContext>
  );
}

function tipCommit(view: HeadView): CommitId | undefined {
  for (let i = view.messages.length - 1; i >= 0; i -= 1) {
    const message = view.messages[i];

    if (message?.status.kind === "landed" || message?.status.kind === "settled") {
      return message.status.commit;
    }
  }

  return undefined;
}
