import { createContext, use, useState, useSyncExternalStore } from "react";
import type { ReactNode } from "react";
import type { Connection, Unsent } from "@nyte-ai/sdk/connect";
import {
  useCanvasesFeed,
  useTranscriptTurns,
  useTurnsFeed,
  useTurnSteps,
} from "@nyte-ai/sdk/react";
import type { FeedState } from "@nyte-ai/sdk/react";
import type {
  CanvasCanvases,
  CanvasDraftView,
  CanvasIslandView,
  CanvasView,
  ChatsChange,
  ChatsRow,
  ChatsRunView,
  IdChat,
} from "@nyte-ai/sdk/server";
import {
  cachedIndex,
  chatDisplayTitle,
  islandDraftKey,
  runIsActive,
  transcriptTurns,
} from "@nyte-ai/sdk/view";
import type { TurnView } from "@nyte-ai/sdk/view";
import { useHost, useHostLive, useHostStatus } from "../computers/host-context.tsx";
import { hostUnavailableReason } from "../computers/host-status.ts";
import type { HostStatus, StatusCopy } from "../computers/host-status.ts";
import { useServerFeeds } from "../inbox/server-feeds.tsx";
import { chatCanvases } from "./canvas-reads.ts";
import type { ChatCanvases } from "./canvas-reads.ts";
import { sameChatStructure } from "./chat-structure.ts";
import type { ChatStructure } from "./chat-structure.ts";
import { ChatFolder } from "./reply-links.tsx";
import { useKeptTranscript } from "./transcript-keeper.ts";

export type { ChatStructure } from "./chat-structure.ts";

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

const Structure = createContext<ChatStructure | undefined>(undefined);

/**
 * The open chat without its turns: who it is, its runs and its server's state. It keeps the same
 * object while a reply streams in, so a part that reads only this doesn't re-render per token.
 */
export function useChatStructure(): ChatStructure {
  const value = use(Structure);
  if (value === undefined) throw new Error("A chat part needs a ChatProvider.");
  return value;
}

const canvasesByCall = cachedIndex((view: CanvasView) => view.call);
const draftsByCall = cachedIndex((draft: CanvasDraftView) => draft.call);
const islandsByKey = cachedIndex<CanvasIslandView>(islandDraftKey);

const CanvasList = createContext<CanvasCanvases | undefined>(undefined);

/**
 * What a reply island reads: the chat's canvases by the call each version is shown at, and the `ui`
 * islands of the replies streaming now by {@linkcode islandDraftKey}. Both change only when
 * canvas.watch does, not per streamed token.
 */
export function useIslandCanvases(): {
  readonly views: ReadonlyMap<string, CanvasView>;
  readonly islands: ReadonlyMap<string, CanvasIslandView>;
} {
  const list = use(CanvasList);

  return { views: canvasesByCall(list?.canvases), islands: islandsByKey(list?.islands) };
}

const ActiveChatContext = createContext<ActiveChat | undefined>(undefined);

/**
 * The open chat in full, turns included. It changes with every streamed token, so a part that
 * doesn't draw turns should read {@link useChatStructure} or {@link useChatPresentation}.
 */
export function useActiveChat(): ActiveChat {
  const chat = use(ActiveChatContext);

  if (chat === undefined) throw new Error("A chat part needs a ChatProvider.");

  return chat;
}

const NO_UNSENT: readonly Unsent[] = [];

function useUnsent(connection: Connection, chat: IdChat): readonly Unsent[] {
  const all = useSyncExternalStore(connection.outbox.subscribe, connection.outbox.get);
  if (all.length === 0) return NO_UNSENT;
  const matching = all.filter((message) => message.chat === chat);
  return matching.length === 0 ? NO_UNSENT : matching;
}

function useStableValue<T>(next: T, equals: (a: T, b: T) => boolean): T {
  const [held, setHeld] = useState(next);

  if (equals(held, next)) return held;
  setHeld(next);

  return next;
}

function sameChatPresentation(a: ChatPresentation, b: ChatPresentation): boolean {
  return (
    a.chat === b.chat &&
    a.connection === b.connection &&
    a.fresh === b.fresh &&
    a.away === b.away &&
    a.canvases.chat === b.canvases.chat
  );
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
  const feed = useTurnsFeed(connection, waiting ? undefined : chat, 0, { brief: true });
  const kept = useKeptTranscript(chat, feed);
  const snapshot = feed.status === "ready" ? feed.data : kept;
  const shown = useTranscriptTurns(connection, chat, snapshot, { brief: true });
  const { work } = useTurnSteps(connection, chat, shown.turns, { brief: true });
  const live = snapshot?.live;
  const canvasFeed = useCanvasesFeed(connection, chat);
  const canvases = chatCanvases(connection, chat);

  const { listed } = feeds;
  const row = listed.find((candidate) => candidate.id === chat);
  const header = snapshot?.chat;
  const parentId = row?.side === true ? undefined : header?.parent?.chat;
  const parentRow = listed.find((candidate) => candidate.id === parentId);
  const parent =
    parentId === undefined
      ? undefined
      : {
          id: parentId,
          name: parentRow === undefined ? "Parent agent" : chatDisplayTitle(parentRow),
        };
  const fresh = useHostLive() && feed.status === "ready";
  const status = useHostStatus(fresh);
  const away = hostUnavailableReason(status.status, host.name);
  const title = chatDisplayTitle(header ?? row);
  const folder = header?.folder ?? row?.folder;
  const activeRun =
    feed.status === "ready" ? feed.data.runs.find((run) => runIsActive(run)) : undefined;
  const latestRun = shown.runs.at(-1);
  const lastTurn = shown.turns.at(-1);
  const lastTurnRun =
    lastTurn === undefined
      ? undefined
      : shown.runs.find((candidate) => candidate.id === lastTurn.run);
  const latestTurnWorking = lastTurnRun !== undefined && runIsActive(lastTurnRun);

  const structure = useStableValue<ChatStructure>(
    {
      id: chat,
      connection,
      hasSnapshot: snapshot !== undefined,
      feedError: feed.status === "error" ? feed.message : undefined,
      header,
      row,
      title,
      folder,
      parent,
      readThrough: snapshot?.read_through,
      lastTurnCreatedAt: lastTurn?.created_at,
      latestRun,
      activeRun,
      latestTurnWorking,
      latestTurnChanges: latestTurnWorking ? undefined : lastTurnRun?.changes,
      liveInbox: feed.status === "ready" ? feed.data.inbox : undefined,
      started: creating,
      host: status,
      away,
      fresh,
    },
    sameChatStructure,
  );

  const presentation = useStableValue<ChatPresentation>(
    { chat, connection, fresh, away, canvases },
    sameChatPresentation,
  );

  const canvasList = canvasFeed.status === "ready" ? canvasFeed.data : undefined;
  const value: ActiveChat = {
    id: chat,
    connection,
    feed,
    snapshot,
    row,
    title,
    folder,
    parent,
    turns: transcriptTurns({
      turns: shown.turns,
      runs: shown.runs,
      work,
      live,
      canvases: canvasesByCall(canvasList?.canvases),
      drafts: draftsByCall(canvasList?.drafts),
    }),
    runs: shown.runs,
    loadEarlier: shown.loadEarlier,
    activeRun,
    unsent,
    started: creating,
    host: status,
    away,
    fresh,
  };

  return (
    <Structure value={structure}>
      <Presentation value={presentation}>
        <ChatFolder value={structure.folder}>
          <CanvasList value={canvasList}>
            <ActiveChatContext value={value}>{children}</ActiveChatContext>
          </CanvasList>
        </ChatFolder>
      </Presentation>
    </Structure>
  );
}
