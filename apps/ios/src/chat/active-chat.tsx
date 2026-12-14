import { createContext, use, useSyncExternalStore } from "react";
import type { ReactNode } from "react";
import type { Connection, Unsent } from "@nyte-ai/sdk/connect";
import { useCanvasesFeed, useTranscriptTurns, useTurnsFeed, useTurnWork } from "@nyte-ai/sdk/react";
import type { FeedState } from "@nyte-ai/sdk/react";
import type { CanvasView, ChatsChange, ChatsRow, ChatsRunView, IdChat } from "@nyte-ai/sdk/server";
import { chatDisplayTitle, runIsActive, transcriptTurns } from "@nyte-ai/sdk/view";
import type { TurnView } from "@nyte-ai/sdk/view";
import { useHost, useHostLive, useHostStatus } from "../computers/host-context.tsx";
import { hostUnavailableReason } from "../computers/host-status.ts";
import type { HostStatus, StatusCopy } from "../computers/host-status.ts";
import { useServerFeeds } from "../inbox/server-feeds.tsx";
import { chatCanvases } from "./canvas-reads.ts";
import type { ChatCanvases } from "./canvas-reads.ts";
import { withKeptWork } from "./kept-transcript.ts";
import { ChatFolder } from "./reply-links.tsx";
import { useKeepTranscript, useKeptTranscript } from "./transcript-keeper.ts";

/** The chat a screen shows, as the shared feeds and view layer read it. */
export interface ActiveChat {
  readonly id: IdChat;
  readonly connection: Connection;
  /** The chat's `turns.watch`: loading, its latest snapshot, or why it ended. */
  readonly feed: FeedState<ChatsChange>;
  /** The snapshot drawn: the feed's, or until it arrives the one kept from the last visit. */
  readonly snapshot: ChatsChange | undefined;
  /** The chat's row in `chats.watch`, while the list holds it: pin, unread and status. */
  readonly row: ChatsRow | undefined;
  readonly title: string;
  readonly folder: string | undefined;
  /** The chat whose agent started this one; undefined in a chat the person owns. */
  readonly parent: { readonly id: IdChat; readonly name: string } | undefined;
  /** Each shown turn as the desktop lays it out, earlier pages first. */
  readonly turns: readonly TurnView[];
  readonly runs: readonly ChatsRunView[];
  /** Reads the page of turns before the oldest shown; undefined when none are older. */
  readonly loadEarlier: (() => Promise<number>) | undefined;
  /** The chat's run that goes now, if one does. */
  readonly activeRun: ChatsRunView | undefined;
  /** This chat's messages in the outbox. */
  readonly unsent: readonly Unsent[];
  /**
   * The outbox holds a message that creates this chat: New Agent started it here, and the server
   * may not have it yet. The chat shows its first message meanwhile.
   */
  readonly started: boolean;
  readonly host: { readonly status: HostStatus; readonly copy: StatusCopy };
  /** Why the server can't act now, or undefined while it can. */
  readonly away: string | undefined;
  /** Whether what shows is current with the server. */
  readonly fresh: boolean;
  /**
   * Fresh, with every turn's steps read from the server on this visit rather than kept from the
   * last one, so decisions about what the person has seen can rest on it.
   */
  readonly reconciled: boolean;
}

/** What rows read that changes far less often than the turns: who the chat is and its freshness. */
export interface ChatPresentation {
  readonly chat: IdChat;
  readonly connection: Connection;
  readonly fresh: boolean;
  readonly away: string | undefined;
  readonly canvases: ChatCanvases;
}

const Presentation = createContext<ChatPresentation | undefined>(undefined);

/** The open chat's identity and freshness, for rows that never need its turns. */
export function useChatPresentation(): ChatPresentation {
  const value = use(Presentation);
  if (!value) throw new Error("A chat part needs a ChatProvider.");
  return value;
}

const ActiveChatContext = createContext<ActiveChat | undefined>(undefined);

export function useActiveChat(): ActiveChat {
  const chat = use(ActiveChatContext);

  if (chat === undefined) throw new Error("A chat part needs a ChatProvider.");

  return chat;
}

function useUnsent(connection: Connection, chat: IdChat): readonly Unsent[] {
  const all = useSyncExternalStore(connection.outbox.subscribe, connection.outbox.get);
  return all.filter((message) => message.chat === chat);
}

function canvasesByCall(views: readonly CanvasView[] | undefined): ReadonlyMap<string, CanvasView> {
  return new Map((views ?? []).map((view) => [view.call, view]));
}

/** Opens a chat for the screen under it: its turns, steps, live work, row and subagents. */
export function ChatProvider({ chat, children }: { chat: IdChat; children: ReactNode }) {
  const { connection, host } = useHost();
  const feeds = useServerFeeds();
  const unsent = useUnsent(connection, chat);
  const creating = unsent.some((message) => message.create !== undefined);
  const waiting = unsent.some(
    (message) => message.create !== undefined && message.state !== "sent",
  );
  const feed = useTurnsFeed(connection, waiting ? undefined : chat);
  const kept = useKeptTranscript(chat);
  const snapshot = feed.status === "ready" ? feed.data : kept?.snapshot;
  const shown = useTranscriptTurns(connection, chat, snapshot);
  const work = useTurnWork(
    connection,
    chat,
    shown.turns.map((turn) => turn.id),
    { brief: true },
  );
  const steps = withKeptWork(work, kept);
  useKeepTranscript(chat, feed, steps.work);
  const latest = steps.work.get(shown.turns.at(-1)?.id ?? "");
  const live = (latest?.status === "ready" ? latest.data.live : undefined) ?? snapshot?.live;
  const canvasFeed = useCanvasesFeed(connection, chat);
  const canvases = chatCanvases(connection, chat);

  const { listed } = feeds;
  const row = listed.find((candidate) => candidate.id === chat);
  const parentId = row?.side === true ? undefined : snapshot?.chat.parent?.chat;
  const parentRow = listed.find((candidate) => candidate.id === parentId);
  const fresh = useHostLive() && feed.status === "ready";
  const status = useHostStatus(fresh);

  const value: ActiveChat = {
    id: chat,
    connection,
    feed,
    snapshot,
    row,
    title: chatDisplayTitle(snapshot?.chat ?? row),
    folder: snapshot?.chat.folder ?? row?.folder,
    parent:
      parentId === undefined
        ? undefined
        : {
            id: parentId,
            name: parentRow === undefined ? "Parent agent" : chatDisplayTitle(parentRow),
          },
    turns: transcriptTurns({
      turns: shown.turns,
      runs: shown.runs,
      work: steps.work,
      live,
      canvases: canvasesByCall(
        canvasFeed.status === "ready" ? canvasFeed.data.canvases : undefined,
      ),
    }),
    runs: shown.runs,
    loadEarlier: shown.loadEarlier,
    activeRun: feed.status === "ready" ? feed.data.runs.find((run) => runIsActive(run)) : undefined,
    unsent,
    started: creating,
    host: status,
    away: hostUnavailableReason(status.status, host.name),
    fresh,
    reconciled: fresh && !steps.kept,
  };

  return (
    <ActiveChatContext value={value}>
      <Presentation value={{ chat, connection, fresh, away: value.away, canvases }}>
        <ChatFolder value={value.folder}>{children}</ChatFolder>
      </Presentation>
    </ActiveChatContext>
  );
}
