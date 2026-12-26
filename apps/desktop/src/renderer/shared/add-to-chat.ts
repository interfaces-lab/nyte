import type { MessageReference } from "./message-references.ts";

type ChatExcerpt =
  | { readonly reference: MessageReference; readonly image?: File; readonly signal?: AbortSignal }
  | { readonly image: File; readonly signal?: AbortSignal };

type ChatExcerptReceiver = (excerpt: ChatExcerpt) => HTMLElement | false | Promise<HTMLElement>;

let receiver: ChatExcerptReceiver | undefined;

let awaited: (() => void) | undefined;

export const NO_CHAT = "Open a chat, then try again.";

export const ADD_TO_CHAT_LABEL = "Add to Chat";

export function receiveChatExcerpts(receive: ChatExcerptReceiver): () => void {
  receiver = receive;
  awaited?.();
  awaited = undefined;

  return () => {
    if (receiver === receive) receiver = undefined;
  };
}

/** Runs `opened` once, when a chat can next take what is added to it. */
export function onceChatOpens(opened: () => void): void {
  awaited = opened;
}

export function addToChat(excerpt: {
  readonly image: File;
  readonly signal?: AbortSignal;
}): Promise<HTMLElement>;
export function addToChat(excerpt: { readonly reference: MessageReference }): boolean;
export function addToChat(excerpt: ChatExcerpt): boolean | Promise<HTMLElement>;
export function addToChat(excerpt: ChatExcerpt): boolean | Promise<HTMLElement> {
  const result = receiver?.(excerpt) ?? false;

  if (excerpt.image === undefined) return result !== false;

  return Promise.resolve(result).then((target) => {
    if (target === false) throw new Error(NO_CHAT);

    return target;
  });
}
