import { createContext, use, useEffect, useState, useSyncExternalStore } from "react";
import type { ReactNode } from "react";
import type { Connection, Unsent } from "@nyte-ai/sdk/connect";
import {
  feedShown,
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
  releaseWithdrawn,
  runIsActive,
  transcriptTurns,
} from "@nyte-ai/sdk/view";
import type { TurnView } from "@nyte-ai/sdk/view";
import { takeBack } from "../composer/draft-records.ts";
import { useHost, useHostLive, useHostStatus } from "../computers/host-context.tsx";
import { hostUnavailableReason } from "../computers/host-status.ts";
import type { HostStatus, StatusCopy } from "../computers/host-status.ts";
import { useServerFeeds } from "../inbox/server-feeds.tsx";
import { chatCanvases } from "./canvas-reads.ts";
import type { ChatCanvases } from "./canvas-reads.ts";
import { sameChatStructure } from "./chat-structure.ts";
import type { ChatStructure } from "./chat-structure.ts";
import { ChatFolder } from "./reply-links.tsx";
import { useKeptTranscript, useOpenChatFirst } from "./transcript-keeper.ts";

export type { ChatStructure } from "./chat-structure.ts";

export interface ActiveChat {
  readonly id: IdChat;
  readonly connection: Connection;
  readonly feed: FeedState<ChatsChange>;
  readonly snapshot: ChatsChange | undefined;
  readonly row: ChatsRow | undefined;
  readonly title: string;
  readonly folder: string | undefined;
  readonly parent: { readonly id: IdChat; readonly name: string } | undefined;
  readonly turns: readonly TurnView[];
  readonly runs: readonly ChatsRunView[];
  readonly loadEarlier: (() => Promise<number>) | undefined;
  readonly activeRun: ChatsRunView | undefined;
  readonly unsent: readonly Unsent[];
  readonly started: boolean;
  readonly host: { readonly status: HostStatus; readonly copy: StatusCopy };
  readonly away: string | undefined;
  readonly fresh: boolean;
}

export interface ChatPresentation {
  readonly chat: IdChat;
  readonly connection: Connection;
  readonly fresh: boolean;
  readonly away: string | undefined;
  readonly canvases: ChatCanvases;
}

const Presentation = createContext<ChatPresentation | undefined>(undefined);

export function useChatPresentation(): ChatPresentation {
  const value = use(Presentation);
  if (!value) throw new Error("A chat part needs a ChatProvider.");
  return value;
}

const Structure = createContext<ChatStructure | undefined>(undefined);

export function useChatStructure(): ChatStructure {
  const value = use(Structure);
  if (value === undefined) throw new Error("A chat part needs a ChatProvider.");
  return value;
}

const canvasesByCall = cachedIndex((view: CanvasView) => view.call);
const draftsByCall = cachedIndex((draft: CanvasDraftView) => draft.call);
const islandsByKey = cachedIndex<CanvasIslandView>(islandDraftKey);

const CanvasList = createContext<CanvasCanvases | undefined>(undefined);

export function useIslandCanvases(): {
  readonly views: ReadonlyMap<string, CanvasView>;
  readonly islands: ReadonlyMap<string, CanvasIslandView>;
} {
  const list = use(CanvasList);

  return { views: canvasesByCall(list?.canvases), islands: islandsByKey(list?.islands) };
}

const ActiveChatContext = createContext<ActiveChat | undefined>(undefined);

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

export function ChatProvider({ chat, children }: { chat: IdChat; children: ReactNode }) {
  const { connection, host, store } = useHost();
  const feeds = useServerFeeds();
  const unsent = useUnsent(connection, chat);
  const creating = unsent.some((message) => message.create !== undefined);
  const waiting = unsent.some(
    (message) => message.create !== undefined && message.state !== "sent",
  );
  const feed = useTurnsFeed(connection, waiting ? undefined : chat, 0, {
    brief: true,
  });
  const { withdrawn } = feed.status === "ready" ? feed.data : {};
  const records = store.data;

  // oxlint-disable-next-line nyte-code/no-direct-effect -- a message taken back while no client had the chat open goes into the draft, which the store keeps
  useEffect(() => {
    if (withdrawn === undefined) return;
    takeBack(connection, records, chat, withdrawn);
    releaseWithdrawn(connection, chat, withdrawn);
  }, [chat, connection, records, withdrawn]);

  const kept = useKeptTranscript(chat, feed);
  const snapshot = feedShown(feed) ?? kept;
  const shown = useTranscriptTurns(connection, chat, snapshot, { brief: true });
  const { work } = useTurnSteps(connection, chat, shown.turns, { brief: true });
  const live = snapshot?.live;
  const canvasFeed = useCanvasesFeed(connection, chat);
  const canvases = chatCanvases(connection, chat);

  const { listed } = feeds;
  const row = listed.find((candidate) => candidate.id === chat);
  useOpenChatFirst(feeds.warmer, chat, feed, row);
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
