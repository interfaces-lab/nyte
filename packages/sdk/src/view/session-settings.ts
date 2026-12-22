/** How the chats list can group chats. */
export const GROUPINGS = ["none", "repository", "updated", "environment"] as const;

/** How the chats list can order chats. */
export const SORTS = ["created", "updated", "status"] as const;

/** What a chats list row can show besides its title. */
export const SHOW_FIELDS = ["updated"] as const;

/** The statuses the chats list can filter by, in the order it groups them. */
export const STATUSES = ["needs-you", "working", "stopped", "draft", "settled"] as const;

/** Where a chat can run. */
export const ENVIRONMENTS = ["cloud", "local"] as const;

/** One of {@linkcode GROUPINGS}. */
export type SessionGrouping = (typeof GROUPINGS)[number];

/** One of {@linkcode SORTS}. */
export type SessionSort = (typeof SORTS)[number];

/** One of {@linkcode SHOW_FIELDS}. */
export type SessionShowField = (typeof SHOW_FIELDS)[number];

/** One of {@linkcode STATUSES}. */
export type SessionStatus = (typeof STATUSES)[number];

/** One of {@linkcode ENVIRONMENTS}. */
export type SessionEnvironment = (typeof ENVIRONMENTS)[number];

/** How the owner set up the chats list. */
export interface SessionViewSettings {
  readonly grouping: SessionGrouping;
  readonly sort: SessionSort;
  readonly show: readonly SessionShowField[];
  readonly statuses: readonly SessionStatus[];
  readonly environments: readonly SessionEnvironment[];
  readonly archived: boolean;
}

/** The chats list's {@linkcode SessionViewSettings} until the owner changes them. */
export const DEFAULT_SESSION_VIEW: SessionViewSettings = Object.freeze({
  grouping: "repository",
  sort: "created",
  show: ["updated"] as const,
  statuses: [],
  environments: [],
  archived: false,
});
