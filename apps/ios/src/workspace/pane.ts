import { createContext, use } from "react";
import { useIsFocused, useRoute } from "expo-router";

/** Where a screen sits while the window is wide enough to show the Inbox beside the chat. */
export type Pane =
  | {
      readonly kind: "sidebar";
      /** The session whose chat is the detail's first page. */
      readonly selectedChat: string | undefined;
      /** Whether a sheet or a full-screen page is over the window. */
      readonly covered: boolean;
    }
  | {
      readonly kind: "detail";
      /** The route key of the detail's first page, which has nothing to go back to. */
      readonly rootKey: string | undefined;
    };

/** `undefined` in a compact window, where every screen is on the one stack. */
export const PaneContext = createContext<Pane | undefined>(undefined);

/**
 * The active screen route key inside the Inbox tabs, so kept-mounted hidden tabs on an iPad
 * sidebar know they are not the visible tab even while the sidebar pane is uncovered.
 */
export const SidebarActiveKey = createContext<string | undefined>(undefined);

/**
 * Whether the screen is in front of the user: focused, or the visible route inside the sidebar
 * with nothing over the window. The sidebar is never the focused route while a chat is open
 * beside it, while hidden tabs inside `TabSlot` stay mounted and must return `false`.
 */
export function useShown(): boolean {
  const focused = useIsFocused();
  const pane = use(PaneContext);
  const activeKey = use(SidebarActiveKey);
  const route = useRoute();

  if (focused) return true;
  if (pane?.kind !== "sidebar" || pane.covered) return false;

  return activeKey === undefined || activeKey === route.key;
}

/** The session selected beside the Inbox, or `undefined` in a compact window. */
export function useSelectedChat(): string | undefined {
  const pane = use(PaneContext);

  return pane?.kind === "sidebar" ? pane.selectedChat : undefined;
}

/** Whether the screen is the detail's first page, so going back would only empty the detail. */
export function useIsDetailRoot(): boolean {
  const pane = use(PaneContext);
  const route = useRoute();

  return pane?.kind === "detail" && pane.rootKey === route.key;
}
