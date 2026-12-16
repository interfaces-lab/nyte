import type { ChatsRunView, IdChat, StoreParent } from "@nyte-ai/sdk/server";
import type { ChatContext } from "@nyte-ai/sdk/view";
import { useSyncExternalStore } from "react";
import { listenerSet } from "../lib/listener-set.ts";

/**
 * What the workbench beside the chat panes needs of a chat: its folder, its runs as turns, the
 * chat that started it, if one did, and how much of its model's context it took.
 */
export interface ChatStage {
  readonly folder: string | undefined;
  readonly runs: readonly ChatsRunView[];
  readonly parent: StoreParent | undefined;
  readonly context: ChatContext | undefined;
}

const published = new Map<IdChat, ChatStage>();

const listeners = listenerSet();

/**
 * Hands a chat's folder and runs to the workbench, which sits beside the chat panes rather than
 * inside a chat. Each chat on screen publishes its own until it unmounts.
 */
export function publishChatStage(chat: IdChat, stage: ChatStage): () => void {
  published.set(chat, stage);
  listeners.notify();

  return () => {
    if (published.get(chat) !== stage) return;
    published.delete(chat);
    listeners.notify();
  };
}

/** The stage the chat on screen published, or undefined while it hasn't. */
export function useChatStage(chat: IdChat | undefined): ChatStage | undefined {
  const read = (): ChatStage | undefined => (chat === undefined ? undefined : published.get(chat));

  return useSyncExternalStore(listeners.subscribe, read, read);
}
