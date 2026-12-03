import type { SessionId } from "@nyte-ai/sdk";
import type { ChatDirectory } from "../chats/index.ts";
import { resolveSideChat } from "./side-chat-state.ts";
import type { SideChatShown } from "./side-chat-state.ts";
import { tabShown } from "../panes/layout.ts";
import { chatPanes } from "../panes/pane-layout.ts";
import { activeTab, tabPlace } from "../tabs/model.ts";
import type { WindowState } from "../tabs/model.ts";
import type { TrayView } from "./tray.ts";

export interface WindowView {
  readonly tabs: WindowState;
  readonly trays: ReadonlyMap<SessionId, TrayView>;
  readonly sides: ReadonlyMap<SessionId, SideChatShown>;
  /** The Side Chat tab while it is on show: the chat it follows, and that chat's newest side chat. */
  readonly side: { readonly parent: SessionId; readonly newest: SessionId | undefined } | undefined;
  readonly settings: boolean;
  readonly covered: boolean;
  readonly focused: boolean;
  readonly chats: ChatDirectory;
}

export interface Exposure {
  readonly shown: ReadonlySet<SessionId>;
  readonly looking: ReadonlySet<SessionId>;
  readonly unread: ReadonlySet<SessionId>;
}

const NONE: ReadonlySet<SessionId> = new Set();

export function expose(view: WindowView): Exposure {
  const placed = place(view);
  const unread = new Set([...unreadOnHost(view.chats)].filter((id) => !placed.looking.has(id)));

  return { ...placed, unread };
}

export function viewedChat(tabs: WindowState): SessionId | null {
  const place = tabPlace(activeTab(tabs));

  return place.kind === "session" ? place.sessionId : null;
}

export function unreadOnHost(chats: ChatDirectory): ReadonlySet<SessionId> {
  return new Set([...chats.values()].flatMap((chat) => (chat.settledUnread ? [chat.id] : [])));
}

function place(view: WindowView): Omit<Exposure, "unread"> {
  const tab = activeTab(view.tabs);

  if (view.settings || tab.view.kind === "page") return { shown: NONE, looking: NONE };

  const layout = tab.view.layout;

  const panes = chatPanes(layout).flatMap((pane) =>
    pane.selection.kind === "session" && tabShown(layout, pane.tab)
      ? [pane.selection.sessionId]
      : [],
  );

  const detail = (parent: SessionId): SessionId | undefined => {
    const tray = view.trays.get(parent);

    return tray?.kind === "detail" ? tray.sessionId : undefined;
  };

  const details = panes.flatMap((parent) => detail(parent) ?? []);

  const drawn =
    view.side === undefined
      ? undefined
      : resolveSideChat(view.sides.get(view.side.parent), view.side.newest);

  const side = drawn?.kind === "chat" ? [drawn.id] : [];

  const inPanes = view.covered
    ? []
    : [...panes.filter((parent) => detail(parent) === undefined), ...details];

  return {
    shown: new Set([...panes, ...details, ...side]),
    looking: view.focused ? new Set([...inPanes, ...side]) : NONE,
  };
}
