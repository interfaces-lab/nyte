import type { Connection } from "@nyte-ai/sdk/connect";
import type {
  ActivityRecord,
  ChatsRow,
  ChatsTurn,
  ExtensionsListed,
  IdChat,
  ModelsView,
} from "@nyte-ai/sdk/server";
import { createContext, useEffect, useSyncExternalStore } from "react";
import type { ComponentType, RefObject } from "react";
import type { Subagents } from "../chat/tools/subagent-call.tsx";
import type { ComposerFocus } from "../composer/composer.tsx";
import type { ComposerSuggestionCatalog } from "../composer/use-suggestions.tsx";
import { messageParts, referenceText } from "../composer/message-references.ts";
import type { ExcerptReference } from "../composer/message-references.ts";
import { listenerSet } from "../lib/listener-set.ts";
import type { WorkbenchViewKey } from "../workbench/model.ts";
import { focusSideChat, showSideChatTab } from "./side-chat-focus.ts";
import { nextSideChat, resolveSideChat, sideChats } from "./side-chat-state.ts";
import type { SideChatEvent, SideChatShown } from "./side-chat-state.ts";

const CONVERSATION_BUDGET = 24_000;

const NONE: readonly ChatsRow[] = [];

const LIVE = new Set(["queued", "running", "stopping", "unresponsive"]);

/** `/sidechat`, the desktop's own command beside the server's. */
export const SIDECHAT_COMMAND = {
  name: "sidechat",
  description: "Ask in a side chat without interrupting this one",
  source: "",
} satisfies ExtensionsListed;

interface SideChatScreen {
  readonly modelsView: ModelsView | undefined;
  readonly activityRecords: readonly ActivityRecord[];
  readonly chats: readonly ChatsRow[];
  readonly onOpenChat?: Subagents["open"];
  readonly disabled: boolean;
}

/** The chat on screen as its Side Chat tab sees it: where its side chats are listed and drawn. */
export interface SideChatHost {
  readonly connection: Connection;
  readonly parent: IdChat;
  /** The folder whose workbench holds the Side Chat tab. */
  readonly folder: WorkbenchViewKey;
  readonly screen: SideChatScreen;
  /** Draws a side chat's conversation and its composer. */
  readonly Conversation: ComponentType<{
    readonly chat: IdChat;
    readonly inputRef: RefObject<ComposerFocus | null>;
  }>;
}

export const SideChatHostContext = createContext<SideChatHost | undefined>(undefined);

interface SideChatsState {
  readonly kept: ReadonlyMap<IdChat, SideChatShown>;
  readonly listed: ReadonlyMap<IdChat, readonly ChatsRow[]>;
}

let state: SideChatsState = { kept: new Map(), listed: new Map() };

const listeners = listenerSet();

function moveSideChat(parent: IdChat, event: SideChatEvent): void {
  const before = state.kept.get(parent);
  const next = nextSideChat(before, event);

  if (next === before) return;
  const kept = new Map(state.kept);

  if (next === undefined) kept.delete(parent);
  else kept.set(parent, next);
  state = { ...state, kept };
  listeners.notify();
}

async function refreshSideChats(connection: Connection, parent: IdChat): Promise<void> {
  const { chats } = await connection.call("chats.list", { parent, side: true });

  state = { ...state, listed: new Map(state.listed).set(parent, chats) };
  listeners.notify();
}

/**
 * Keeps the parent's side chats listed while its chat is on screen, none for no parent. `busy`
 * names the side chats `chats.watch` holds while their runs go, so a run that starts or ends lists
 * them again.
 */
export function useSideChatList(
  connection: Connection,
  parent: IdChat | undefined,
  busy: string,
): void {
  // oxlint-disable-next-line nyte-code/no-direct-effect -- lists the side chats once per parent and again whenever one starts or stops running
  useEffect(() => {
    if (parent !== undefined) refreshSideChats(connection, parent).catch(() => undefined);
  }, [connection, parent, busy]);
}

/** What `/` offers in a chat that has a Side Chat tab: its own commands and `/sidechat`. */
export function withSideChatCommand(catalog: ComposerSuggestionCatalog): ComposerSuggestionCatalog {
  return catalog.status === "ready"
    ? {
        ...catalog,
        data: { ...catalog.data, commands: [...catalog.data.commands, SIDECHAT_COMMAND] },
      }
    : catalog;
}

/** Marks a side chat read, so the Side Chat tab drops its unread mark. */
export async function markSideChatRead(
  connection: Connection,
  parent: IdChat,
  chat: IdChat,
): Promise<void> {
  await connection.call("chats.mark_read", { chat });
  await refreshSideChats(connection, parent);
}

export function useSideChats(parent: IdChat): readonly ChatsRow[] {
  return sideChats(
    useSyncExternalStore(listeners.subscribe, () => state.listed.get(parent) ?? NONE),
  );
}

/** What the Side Chat tab draws for `parent`, whose side chats are `sides`. */
export function useShownSideChat(parent: IdChat, sides: readonly ChatsRow[]): SideChatShown {
  return resolveSideChat(
    useSyncExternalStore(listeners.subscribe, () => state.kept.get(parent)),
    sides.at(-1)?.id,
  );
}

/** How the Side Chat tab marks the side chat drawn for `parent`: working while it runs, unread while its reply is unseen. */
export function useSideChatMark(parent: IdChat): {
  readonly working: boolean;
  readonly unread: boolean;
} {
  const sides = useSideChats(parent);
  const shown = useShownSideChat(parent, sides);
  const chat = shown.kind === "chat" ? sides.find((side) => side.id === shown.id) : undefined;

  return {
    working: shown.kind === "starting" || LIVE.has(chat?.status ?? ""),
    unread: chat?.unread === true,
  };
}

/**
 * `/sidechat`: brings the Side Chat tab to the front on the chat `question` starts and leaves focus where it is,
 * or on a new question, which takes focus.
 */
export function askOnTheSide(
  host: Pick<SideChatHost, "connection" | "parent" | "folder">,
  question: string,
): Promise<void> {
  const asked = question.trim();

  if (asked !== "") {
    showSideChatTab(host.folder);

    return startSideChat(host.connection, host.parent, asked);
  }

  focusSideChat(host.folder);
  moveSideChat(host.parent, { kind: "show", shown: newQuestion("", null) });

  return Promise.resolve();
}

export function showSideChat(parent: IdChat, id: IdChat): void {
  moveSideChat(parent, { kind: "show", shown: { kind: "chat", id } });
}

export async function startSideChat(
  connection: Connection,
  parent: IdChat,
  question: string,
): Promise<void> {
  const starting: SideChatShown = { kind: "starting", question };
  moveSideChat(parent, { kind: "show", shown: starting });
  const id: IdChat = `chat_${crypto.randomUUID()}`;

  try {
    await connection.call("chats.create", { id, side_of: parent });
    await connection.call("chats.send", {
      chat: id,
      id: `entry_${crypto.randomUUID()}`,
      text: question,
    });
    await refreshSideChats(connection, parent);
    moveSideChat(parent, { kind: "replace", from: starting, to: { kind: "chat", id } });
  } catch (cause: unknown) {
    moveSideChat(parent, {
      kind: "replace",
      from: starting,
      to: newQuestion(question, `Couldn't start the side chat: ${errorMessage(cause)}`),
    });
  }
}

export async function archiveSideChat(
  connection: Connection,
  parent: IdChat,
  id: IdChat,
): Promise<void> {
  const sides = sideChats(state.listed.get(parent) ?? NONE);
  const rest = sides.findLast((side) => side.id !== id);

  const next: SideChatShown =
    rest === undefined ? newQuestion("", null) : { kind: "chat", id: rest.id };

  moveSideChat(parent, { kind: "archive", id, newest: sides.at(-1)?.id, next });

  try {
    await connection.call("chats.archive", { chat: id, archived: true });
    await refreshSideChats(connection, parent);
  } catch {
    moveSideChat(parent, { kind: "replace", from: next, to: { kind: "chat", id } });
  }
}

export function sideChatExcerpt(
  chat: IdChat,
  title: string,
  turns: readonly ChatsTurn[],
  budget = Infinity,
): ExcerptReference {
  return {
    kind: "excerpt",
    source: { kind: "chat", session: chat, title },
    text: conversationText(turns, budget),
  };
}

async function currentConversation(
  connection: Connection,
  parent: IdChat,
): Promise<ExcerptReference> {
  const read = await connection.call("chats.read", { chat: parent });

  return sideChatExcerpt(parent, read.chat.title, read.turns, CONVERSATION_BUDGET);
}

/**
 * The text a chat sends for `text`: in a side chat of `sideOf`, each `@current-conversation`
 * becomes that chat as it stands now.
 */
export async function sentFrom(
  connection: Connection,
  sideOf: IdChat | undefined,
  text: string,
): Promise<string> {
  const parts = messageParts(text, { complete: true });

  if (
    sideOf === undefined ||
    !parts.some((part) => part.kind === "reference" && part.reference.kind === "mention")
  ) {
    return text;
  }
  const conversation = await currentConversation(connection, sideOf);

  return parts
    .map((part) => {
      if (part.kind === "text") return part.text;

      return part.reference.kind === "mention" ? referenceText(conversation) : part.source;
    })
    .join("");
}

function conversationText(turns: readonly ChatsTurn[], budget: number): string {
  const kept: string[] = [];
  let used = 0;

  for (const line of turns.flatMap(turnLines).toReversed()) {
    if (kept.length === 0 && line.length > budget) {
      kept.push(`…${line.slice(line.length - budget)}`);
      break;
    }

    if (used + line.length > budget) break;
    kept.push(line);
    used += line.length + 2;
  }

  return kept.reverse().join("\n\n");
}

function turnLines(turn: ChatsTurn): readonly string[] {
  const asked = turn.text === undefined ? [] : [`User: ${turn.text}`];

  return turn.answer === undefined ? asked : [...asked, `Assistant: ${turn.answer.text}`];
}

function newQuestion(question: string, error: string | null): SideChatShown {
  return { kind: "new", id: crypto.randomUUID(), error, question };
}

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}
