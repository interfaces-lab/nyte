export type InboxShow = "all" | "active" | "archived";

export const INBOX_TAB_PATHS = {
  all: "/(agents)?active=0",
  active: "/(agents)?active=1",
  archived: "/archived",
} as const satisfies Record<InboxShow, string>;
