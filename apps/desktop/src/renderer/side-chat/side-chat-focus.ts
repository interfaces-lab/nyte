import { freeKey, primaryModifier } from "../lib/window-keys.ts";
import type { WorkbenchViewKey } from "../workbench/model.ts";
import { workbench } from "../workbench/store.ts";
import "./side-chat-kind.ts";

export const SIDE_CHAT_PANEL = { "data-side-chat": "" } as const;

let panel: (() => void) | undefined;

let chat: (() => void) | undefined;

let waiting = false;

export function sideChatHasFocus(): boolean {
  return document.activeElement?.closest("[data-side-chat]") != null;
}

export function receiveSideChatFocus(focus: () => void): () => void {
  panel = focus;

  if (waiting) focus();
  waiting = false;

  return () => {
    if (panel === focus) panel = undefined;
  };
}

export function receiveChatFocus(focus: () => void): () => void {
  chat = focus;

  return () => {
    if (chat === focus) chat = undefined;
  };
}

export function showSideChatTab(view: WorkbenchViewKey): void {
  workbench.dispatch(view, {
    kind: "open",
    tab: { id: crypto.randomUUID(), kind: "side" },
    activate: true,
  });
}

export function focusChat(): void {
  const focused = document.activeElement;

  if (sideChatHasFocus() && focused instanceof HTMLElement) focused.blur();
  chat?.();
}

export function focusSideChat(view: WorkbenchViewKey): void {
  showSideChatTab(view);

  if (panel === undefined) waiting = true;
  else panel();
}

export function toggleSideChat(view: WorkbenchViewKey): void {
  if (sideChatHasFocus()) focusChat();
  else focusSideChat(view);
}

export function togglesSideChat(
  event: Pick<
    KeyboardEvent,
    "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey" | "defaultPrevented" | "isComposing"
  >,
  mac: boolean,
): boolean {
  if (!freeKey(event) || event.shiftKey || event.altKey || event.code !== "KeyJ") return false;

  return primaryModifier(event, mac);
}
