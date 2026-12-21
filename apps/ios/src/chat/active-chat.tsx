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
  CanvasDraftView,
  CanvasIslandView,
  CanvasView,
  ChatsChange,
  ChatsRow,
  ChatsRunView,
  IdChat,
} from "@nyte-ai/sdk/server";
import { chatDisplayTitle, islandDraftKey, runIsActive, transcriptTurns } from "@nyte-ai/sdk/view";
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
  /** The chat's canvases by the call each version is shown at. */
  readonly canvasViews: ReadonlyMap<string, CanvasView>;
  /** The `ui` islands of the replies streaming now, by {@linkcode islandDraftKey}. */
  readonly islands: ReadonlyMap<string, CanvasIslandView>;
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
const NO_CANVASES: ReadonlyMap<string, CanvasView> = new Map();
const NO_DRAFTS: ReadonlyMap<string, CanvasDraftView> = new Map();

function useUnsent(connection: Connection, chat: IdChat): readonly Unsent[] {
  const all = useSyncExternalStore(connection.outbox.subscribe, connection.outbox.get);
  if (all.length === 0) return NO_UNSENT;
  const matching = all.filter((message) => message.chat === chat);
  return matching.length === 0 ? NO_UNSENT : matching;
}

const canvasesMapCache = new WeakMap<readonly CanvasView[], ReadonlyMap<string, CanvasView>>();

function canvasesByCall(views: readonly CanvasView[] | undefined): ReadonlyMap<string, CanvasView> {
  if (views === undefined || views.length === 0) return NO_CANVASES;
  const cached = canvasesMapCache.get(views);
  if (cached !== undefined) return cached;
  const map = new Map<string, CanvasView>();
  for (let i = 0; i < views.length; i += 1) {
    const view = views[i];
    if (view !== undefined) map.set(view.call, view);
  }
  canvasesMapCache.set(views, map);
  return map;
}

const draftsMapCache = new WeakMap<
  readonly CanvasDraftView[],
  ReadonlyMap<string, CanvasDraftView>
>();

function draftsByCall(
  drafts: readonly CanvasDraftView[] | undefined,
): ReadonlyMap<string, CanvasDraftView> {
  if (drafts === undefined || drafts.length === 0) return NO_DRAFTS;
  const cached = draftsMapCache.get(drafts);
  if (cached !== undefined) return cached;
  const map = new Map(drafts.map((draft) => [draft.call, draft]));
  draftsMapCache.set(drafts, map);
  return map;
}

const NO_ISLANDS: ReadonlyMap<string, CanvasIslandView> = new Map();

const islandsMapCache = new WeakMap<
  readonly CanvasIslandView[],
  ReadonlyMap<string, CanvasIslandView>
>();

function islandsByKey(
  islands: readonly CanvasIslandView[] | undefined,
): ReadonlyMap<string, CanvasIslandView> {
  if (islands === undefined || islands.length === 0) return NO_ISLANDS;
  const cached = islandsMapCache.get(islands);
  if (cached !== undefined) return cached;
  const map = new Map(islands.map((island) => [islandDraftKey(island), island]));
  islandsMapCache.set(islands, map);
  return map;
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

  const canvasViews = canvasesByCall(
    canvasFeed.status === "ready" ? canvasFeed.data.canvases : undefined,
  );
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
      canvases: canvasViews,
      drafts: draftsByCall(canvasFeed.status === "ready" ? canvasFeed.data.drafts : undefined),
    }),
    canvasViews,
    islands: islandsByKey(canvasFeed.status === "ready" ? canvasFeed.data.islands : undefined),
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
          <ActiveChatContext value={value}>{children}</ActiveChatContext>
        </ChatFolder>
      </Presentation>
    </Structure>
  );
}
