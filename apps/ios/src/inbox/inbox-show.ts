/** Which of the host's chats an Inbox tab lists, besides the project and the search. */
export type InboxShow = "all" | "active" | "archived";

/** Both scopes share a primary screen. Changing scope never pushes a second list. */
export const INBOX_TAB_PATHS = {
  all: "/(agents)?active=0",
  active: "/(agents)?active=1",
  archived: "/archived",
} as const satisfies Record<InboxShow, string>;
