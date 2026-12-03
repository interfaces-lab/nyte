import type { HostState } from "../contract/bridge.ts";
import { keys, queryDataReader } from "../data/query-client.ts";
import { focusWithin } from "../lib/focus-owner.ts";
import { windowTabs } from "../tabs/window-tabs.ts";
import { revealChatPanel } from "../workbench/commands.ts";
import type { WorkbenchViewKey } from "../workbench/model.ts";
import { workbenchViewKey } from "../workbench/paths.ts";
import { launch } from "./launch.ts";

/** Marks the Side Chat panel's root, so focus inside it can be told from focus in the chat. */
export const SIDE_CHAT_PANEL = { "data-side-chat": "" } as const;

const readHost = queryDataReader<HostState>(keys.host);

let panel: (() => void) | undefined;

let waiting = false;

function currentView(): WorkbenchViewKey {
  return workbenchViewKey(readHost()?.workspace?.path);
}

export function sideChatHasFocus(): boolean {
  return focusWithin("[data-side-chat]");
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

/** Brings the Side Chat tab of the current workspace to the front. */
export function showSideChatTab(): void {
  launch(currentView(), "side");
}

/**
 * Moves focus to the composer of the chat in focus, showing the chat first when the workbench covers it.
 * That composer takes focus only when no field outside the chat holds it, so the side chat gives it up first.
 */
export function focusChat(): void {
  const focused = document.activeElement;

  revealChatPanel(currentView());

  if (sideChatHasFocus() && focused instanceof HTMLElement) focused.blur();
  const layout = windowTabs.panes().layout;
  layout.requestFocus(layout.getSnapshot().focus[0]);
}

/** Brings the Side Chat tab to the front and focuses its composer. */
export function focusSideChat(): void {
  showSideChatTab();

  if (panel === undefined) waiting = true;
  else panel();
}

/** From the Side Chat panel, returns to the chat in focus. From anywhere else, shows that chat's side chat and focuses its composer. */
export function toggleSideChat(): void {
  if (sideChatHasFocus()) focusChat();
  else focusSideChat();
}
