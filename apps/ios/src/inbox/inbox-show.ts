/** Which of the host's chats an Inbox tab lists, besides the project and the search. */
export type InboxShow = "all" | "active" | "archived";

/** Where each list tab lives. `/` is Home, where a new agent starts. */
export const INBOX_TAB_PATHS = {
  all: "/agents",
  active: "/active",
  archived: "/archived",
} as const satisfies Record<InboxShow, string>;
