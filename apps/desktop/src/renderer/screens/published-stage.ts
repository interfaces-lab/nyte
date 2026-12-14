import type { ChatsRunView, IdChat } from "@nyte-ai/sdk/server";
import { useSyncExternalStore } from "react";

/** What the workbench beside the chat panes needs of a chat: its folder, and its runs as turns. */
export interface ChatStage {
  readonly folder: string | undefined;
  readonly runs: readonly ChatsRunView[];
}

const published = new Map<IdChat, ChatStage>();

const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

/**
 * Hands a chat's folder and runs to the workbench, which sits beside the chat panes rather than
 * inside a chat. Each chat on screen publishes its own until it unmounts.
 */
export function publishChatStage(chat: IdChat, stage: ChatStage): () => void {
  published.set(chat, stage);
  notify();

  return () => {
    if (published.get(chat) !== stage) return;
    published.delete(chat);
    notify();
  };
}

/** The stage the chat on screen published, or undefined while it hasn't. */
export function useChatStage(chat: IdChat | undefined): ChatStage | undefined {
  const read = (): ChatStage | undefined => (chat === undefined ? undefined : published.get(chat));

  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);

      return () => listeners.delete(listener);
    },
    read,
    read,
  );
}
