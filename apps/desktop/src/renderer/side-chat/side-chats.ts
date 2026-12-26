import type { Connection } from "@nyte-ai/sdk/connect";
import type {
  ActivityRecord,
  ChatsRow,
  ChatsTurn,
  ExtensionsListed,
  IdChat,
  IdEntry,
  ModelsView,
  StoreModel,
} from "@nyte-ai/sdk/server";
import { nextDraft, textView } from "@nyte-ai/sdk/view";
import type { ComposerView } from "@nyte-ai/sdk/view";
import { toast } from "@nyte-ai/ui/toast";
import { createContext, useEffect, useSyncExternalStore } from "react";
import type { ComponentType, RefObject } from "react";
import type { Subagents } from "../chat/tools/subagent-call.tsx";
import type { ComposerFocus } from "../composer/composer.tsx";
import { composerDrafts } from "../composer/drafts.ts";
import type { DraftOwner } from "../composer/drafts.ts";
import { nyteModel, runsOwnModel } from "../composer/harness.ts";
import type { ModelChoice } from "../composer/harness.ts";
import { lastUsed } from "../composer/last-used.ts";
import type { ComposerSuggestionCatalog } from "../composer/use-suggestions.tsx";
import { announceArchived } from "../lib/archive-toast.ts";
import { messageParts, referenceText } from "../shared/message-references.ts";
import type { ExcerptReference } from "../shared/message-references.ts";
import { listenerSet } from "../lib/listener-set.ts";
import type { WorkbenchViewKey } from "../workbench/model.ts";
import { focusSideChat, showSideChatTab } from "./side-chat-focus.ts";
import { nextSideChat, resolveSideChat, sideChats } from "./side-chat-state.ts";
import type { SideChatEvent, SideChatShown } from "./side-chat-state.ts";
import { keepSentView } from "../composer/sent-views.ts";
import { errorMessage } from "../../shared/error-message.ts";

const CONVERSATION_BUDGET = 24_000;

const NONE: readonly ChatsRow[] = [];

const LIVE = new Set(["queued", "running", "stopping", "unresponsive"]);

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
  readonly onForked?: (chat: IdChat) => void;
  readonly disabled: boolean;
}

export interface SideChatHost {
  readonly connection: Connection;
  readonly parent: IdChat;
  readonly folder: WorkbenchViewKey;
  readonly screen: SideChatScreen;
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

export function withSideChatCommand(catalog: ComposerSuggestionCatalog): ComposerSuggestionCatalog {
  return catalog.status === "ready"
    ? {
        ...catalog,
        data: { ...catalog.data, commands: [...catalog.data.commands, SIDECHAT_COMMAND] },
      }
    : catalog;
}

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

export function useShownSideChat(parent: IdChat, sides: readonly ChatsRow[]): SideChatShown {
  return resolveSideChat(
    useSyncExternalStore(listeners.subscribe, () => state.kept.get(parent)),
    sides.at(-1)?.id,
  );
}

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

export function sideQuestionOwner(parent: IdChat): DraftOwner {
  return `chat:${parent}:side`;
}

export interface SideAnswerer {
  readonly agent: string | undefined;
  readonly choice: ModelChoice | undefined;
}

/** Only a model Nyte runs itself can be held to reading, so another answers beside any other agent. */
export function sideAnswerer(
  models: ModelsView | undefined,
  model: StoreModel | undefined,
): SideAnswerer {
  const answers = model ?? models?.default.model;

  return runsOwnModel(models, answers)
    ? {
        agent: models?.providers.find((provider) => provider.id === answers?.provider)?.name,
        choice: nyteModel(models, lastUsed.get().nyte),
      }
    : { agent: undefined, choice: undefined };
}

/** Why a side chat's model can't answer, given the models Nyte runs itself. */
export function sideModelWaits(
  models: ModelsView | undefined,
  model: StoreModel | undefined,
): string | undefined {
  const answers = model ?? models?.default.model;

  return models === undefined ||
    answers === undefined ||
    models.providers.some((provider) => provider.id === answers.provider)
    ? undefined
    : "Choose a model Nyte runs itself";
}

export function openNewSideChat(host: Pick<SideChatHost, "parent" | "folder">): void {
  focusSideChat(host.folder);
  moveSideChat(host.parent, { kind: "show", shown: newQuestion(null) });
}

export async function askOnTheSide(
  host: Pick<SideChatHost, "connection" | "parent" | "folder">,
  question: string,
  answerer: SideAnswerer,
): Promise<void> {
  const text = question.trim();

  if (text !== "" && (answerer.agent === undefined || answerer.choice !== undefined)) {
    showSideChatTab(host.folder);

    return startSideChat(host.connection, host.parent, {
      sent: textView(text),
      choice: answerer.choice,
    });
  }
  if (text !== "") keepQuestion(host.parent, textView(text));
  openNewSideChat(host);
}

export function showSideChat(parent: IdChat, id: IdChat): void {
  moveSideChat(parent, { kind: "show", shown: { kind: "chat", id } });
}

function keepQuestion(parent: IdChat, view: ComposerView): void {
  composerDrafts.update(sideQuestionOwner(parent), (current) =>
    nextDraft(current, { kind: "unsent", view }),
  );
}

export interface SideQuestion {
  readonly sent: ComposerView;
  readonly choice: Partial<ModelChoice> | undefined;
  readonly id?: IdChat;
  readonly entry?: IdEntry;
}

export async function startSideChat(
  connection: Connection,
  parent: IdChat,
  {
    sent,
    choice,
    id = `chat_${crypto.randomUUID()}`,
    entry = `entry_${crypto.randomUUID()}`,
  }: SideQuestion,
): Promise<void> {
  const text = sent.document.text.trim();
  const files = sent.attachments.map((attachment) => attachment.upload.path);
  const starting: SideChatShown = { kind: "starting", question: text };
  keepSentView(sent, { chat: id, sent: { id: entry, text, files } });
  moveSideChat(parent, { kind: "show", shown: starting });

  try {
    await connection.call("chats.create", { id, side_of: parent, ...choice });
    await connection.call("chats.send", {
      chat: id,
      id: entry,
      text,
      files: files.map((path) => ({ path })),
    });
    await refreshSideChats(connection, parent);
    moveSideChat(parent, { kind: "replace", from: starting, to: { kind: "chat", id } });
  } catch (cause: unknown) {
    keepQuestion(parent, sent);
    moveSideChat(parent, {
      kind: "replace",
      from: starting,
      to: newQuestion(`Couldn't start the side chat: ${errorMessage(cause)}`),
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
    rest === undefined ? newQuestion(null) : { kind: "chat", id: rest.id };

  moveSideChat(parent, { kind: "archive", id, newest: sides.at(-1)?.id, next });

  try {
    await connection.call("chats.archive", { chat: id, archived: true });
  } catch (cause: unknown) {
    moveSideChat(parent, { kind: "replace", from: next, to: { kind: "chat", id } });
    toast.add({
      type: "error",
      title: "Couldn't archive the side chat.",
      description: errorMessage(cause),
    });

    return;
  }
  announceArchived(id, () => void restoreSideChat(connection, parent, id));
  await refreshSideChats(connection, parent).catch(() => undefined);
}

async function restoreSideChat(connection: Connection, parent: IdChat, id: IdChat): Promise<void> {
  try {
    await connection.call("chats.archive", { chat: id, archived: false });
    await refreshSideChats(connection, parent);
    showSideChat(parent, id);
  } catch (cause: unknown) {
    toast.add({
      type: "error",
      title: "Couldn't bring the side chat back.",
      description: errorMessage(cause),
    });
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

export async function sentFrom(
  connection: Connection,
  sideOf: IdChat | undefined,
  text: string,
  before?: string,
): Promise<string> {
  if (before !== undefined) return before;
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

function newQuestion(error: string | null): SideChatShown {
  return { kind: "new", id: crypto.randomUUID(), error };
}
