import type { ChatsRunView, IdChat, StoreParent } from "@nyte-ai/sdk/server";
import type { ChatContext } from "@nyte-ai/sdk/view";
import { useEffect, useRef, useSyncExternalStore } from "react";
import type { RefObject } from "react";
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

const publishers = new Map<IdChat, readonly RefObject<ChatStage | undefined>[]>();

const listeners = listenerSet();

/**
 * Hands a chat's folder, runs, parent and context to the workbench, which sits beside the chat
 * panes rather than inside a chat. The stage is published while the calling screen is shown. An
 * undefined `stage` publishes nothing yet, as before the chat's first snapshot. A stage equal to
 * the one held keeps its identity, so a streamed token doesn't render the workbench again. When
 * several screens show one chat, the workbench reads the stage of the last one shown, and the
 * others' stages stay until those screens go.
 */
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

/** The stage a screen on show published for the chat, or undefined while none has. */
export function useChatStage(chat: IdChat | undefined): ChatStage | undefined {
  const read = (): ChatStage | undefined =>
    chat === undefined
      ? undefined
      : publishers.get(chat)?.findLast((each) => each.current !== undefined)?.current;

  return useSyncExternalStore(listeners.subscribe, read, read);
}
