const INBOX_ROUTE = "(inbox)";

const CHAT_ROUTE = "chat/[id]";

const NEW_AGENT_ROUTE = "new";

const REGULAR_MIN_WIDTH = 700;

const SIDEBAR = { fraction: 0.3, min: 320, max: 400 } as const;

export type WorkspaceLayout =
  | { readonly kind: "compact" }
  | { readonly kind: "regular"; readonly sidebarWidth: number };

/**
 * A window of 700pt or more shows the Inbox in a sidebar beside the chat. Below that the sidebar
 * would leave the chat narrower than an iPhone, so an iPhone, Slide Over and half of a Split View
 * stay one stack.
 */
export function workspaceLayout(windowWidth: number): WorkspaceLayout {
  if (windowWidth < REGULAR_MIN_WIDTH) return { kind: "compact" };

  return {
    kind: "regular",
    sidebarWidth: Math.round(
      Math.min(Math.max(windowWidth * SIDEBAR.fraction, SIDEBAR.min), SIDEBAR.max),
    ),
  };
}

export interface WorkspaceRoute {
  readonly key: string;
  readonly name: string;
  readonly params?: object | undefined;
}

export interface Panes<Route> {
  /** The Inbox, and any sheet opened while no page is beside it. */
  readonly sidebar: readonly Route[];
  /** The pages beside the Inbox, first the selected one, and the sheets over them. Empty with nothing selected. */
  readonly detail: readonly Route[];
}

/**
 * Deals one stack's routes to the two panes. `undefined` when the stack doesn't start at the
 * Inbox, as while a host link resolves: then it stays one stack.
 */
export function splitPanes<Route extends WorkspaceRoute>(
  routes: readonly Route[],
  coversWindow: (route: Route) => boolean,
): Panes<Route> | undefined {
  const [inbox, ...above] = routes;

  if (inbox?.name !== INBOX_ROUTE) return undefined;
  const firstPage = above.findIndex((route) => !coversWindow(route));
  const sheets = firstPage === -1 ? above.length : firstPage;

  return { sidebar: [inbox, ...above.slice(0, sheets)], detail: above.slice(sheets) };
}

/** The session id of a chat route, or `undefined` for any other route. */
export function chatId(route: WorkspaceRoute | undefined): string | undefined {
  if (route?.name !== CHAT_ROUTE || route.params === undefined || !("id" in route.params)) {
    return undefined;
  }

  return typeof route.params.id === "string" ? route.params.id : undefined;
}

interface StackState<Route> {
  readonly index: number;
  readonly routes: readonly Route[];
}

/**
 * What a regular-width window does with a navigation the stack just reduced from `before` to
 * `after`. Going to a chat, as an Inbox row, the palette, an alert and a link do, selects it: it
 * becomes the only page beside the Inbox. So does New Agent. Pushing a chat, as a chat does for
 * its subagent, drills in and keeps Back. A selected chat that is already open keeps its route, so
 * it keeps its scroll position and draft. Returns `after` itself when it stands.
 */
export function selectDetail<Route extends WorkspaceRoute, State extends StackState<Route>>(
  before: State,
  after: State,
  action: string,
): State {
  const inbox = after.routes[0];
  const top = after.routes[after.index];

  if (inbox?.name !== INBOX_ROUTE || top === undefined || after.index === 0) return after;

  if (before.routes.some((route) => route.key === top.key)) return after;
  const chat = chatId(top);
  const selects = top.name === NEW_AGENT_ROUTE || (chat !== undefined && action !== "PUSH");

  if (!selects) return after;

  const open =
    chat === undefined
      ? undefined
      : before.routes.slice(1, before.index + 1).find((route) => chatId(route) === chat);

  if (open === undefined && after.index === 1) return after;

  return {
    ...after,
    index: 1,
    routes: [inbox, open ?? top, ...after.routes.slice(after.index + 1)],
  };
}
