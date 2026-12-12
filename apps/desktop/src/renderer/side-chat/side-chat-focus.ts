import type { WorkbenchViewKey } from "../workbench/model.ts";
import { workbench } from "../workbench/store.ts";

/** Marks the Side Chat panel's root, so focus inside it can be told from focus in the chat. */
export const SIDE_CHAT_PANEL = { "data-side-chat": "" } as const;

let panel: (() => void) | undefined;

let chat: (() => void) | undefined;

let waiting = false;

export function sideChatHasFocus(): boolean {
  return document.activeElement?.closest("[data-side-chat]") != null;
}

/** The Side Chat panel on show takes the requests to focus its composer. One made before the panel is drawn waits for it. */
export function receiveSideChatFocus(focus: () => void): () => void {
  panel = focus;

  if (waiting) focus();
  waiting = false;

  return () => {
    if (panel === focus) panel = undefined;
  };
}

/** The chat on screen takes the requests to focus its composer. */
export function receiveChatFocus(focus: () => void): () => void {
  chat = focus;

  return () => {
    if (chat === focus) chat = undefined;
  };
}

/** Brings the Side Chat tab of the folder's workbench to the front. */
export function showSideChatTab(view: WorkbenchViewKey): void {
  workbench.dispatch(view, {
    kind: "open",
    tab: { id: crypto.randomUUID(), kind: "side" },
    activate: true,
  });
}

/**
 * Moves focus to the composer of the chat on screen. That composer takes focus only when no field
 * outside the chat holds it, so the side chat gives it up first.
 */
export function focusChat(): void {
  const focused = document.activeElement;

  if (sideChatHasFocus() && focused instanceof HTMLElement) focused.blur();
  chat?.();
}

/** Brings the Side Chat tab to the front and focuses its composer. */
export function focusSideChat(view: WorkbenchViewKey): void {
  showSideChatTab(view);

  if (panel === undefined) waiting = true;
  else panel();
}

/** From the Side Chat panel, returns to the chat on screen. From anywhere else, shows that chat's side chat and focuses its composer. */
export function toggleSideChat(view: WorkbenchViewKey): void {
  if (sideChatHasFocus()) focusChat();
  else focusSideChat(view);
}

/** The old `sidechat.toggle` chord, ⌘J on a Mac and Ctrl+J elsewhere. */
export function togglesSideChat(
  event: Pick<
    KeyboardEvent,
    "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey" | "isComposing"
  >,
  mac: boolean,
): boolean {
  if (event.isComposing || event.shiftKey || event.altKey || event.code !== "KeyJ") return false;

  return mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
}
