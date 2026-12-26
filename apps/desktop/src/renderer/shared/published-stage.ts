import type { ChatsChatHeader, ChatsRunView, IdChat, StoreParent } from "@nyte-ai/sdk/server";
import type { ChatContext } from "@nyte-ai/sdk/view";
import { useEffect, useRef, useSyncExternalStore } from "react";
import type { RefObject } from "react";
import { listenerSet } from "../lib/listener-set.ts";

export interface ChatStage {
  readonly folder: string | undefined;
  readonly runs: readonly ChatsRunView[];
  readonly parent: StoreParent | undefined;
  readonly context: ChatContext | undefined;
  readonly chat?: ChatsChatHeader;
}

const publishers = new Map<IdChat, readonly RefObject<ChatStage | undefined>[]>();

const listeners = listenerSet();

export function usePublishedChatStage(chat: IdChat, stage: ChatStage | undefined): void {
  const publisher = useRef<ChatStage | undefined>(undefined);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- a screen on show is one of its chat's publishers until it is hidden or unmounts
  useEffect(() => {
    const held = publishers.get(chat) ?? [];
    publishers.set(chat, [...held, publisher]);
    listeners.notify();

    return () => {
      const left = (publishers.get(chat) ?? []).filter((each) => each !== publisher);
      if (left.length === 0) publishers.delete(chat);
      else publishers.set(chat, left);
      listeners.notify();
    };
  }, [chat, publisher]);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- the stage changes with the chat's snapshot, and only a change by value is told
  useEffect(() => {
    const held = publisher.current;

    if (
      held === stage ||
      (held !== undefined &&
        stage !== undefined &&
        held.folder === stage.folder &&
        held.parent === stage.parent &&
        held.chat?.title === stage.chat?.title &&
        held.chat?.archived === stage.chat?.archived &&
        held.context?.tokens === stage.context?.tokens &&
        held.context?.window === stage.context?.window &&
        held.runs.length === stage.runs.length &&
        held.runs.every((run, index) => run === stage.runs[index]))
    ) {
      return;
    }
    publisher.current = stage;
    listeners.notify();
  });
}

export function useChatStage(chat: IdChat | undefined): ChatStage | undefined {
  const read = (): ChatStage | undefined =>
    chat === undefined
      ? undefined
      : publishers.get(chat)?.findLast((each) => each.current !== undefined)?.current;

  return useSyncExternalStore(listeners.subscribe, read, read);
}
