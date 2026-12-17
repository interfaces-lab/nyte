export const INBOX_TABS = [
  {
    name: "agents",
    href: "/(agents)",
    newHref: "/(agents)/new",
    section: {
      label: "Chats",
      icon: "message",
      chosenIcon: "message.fill",
    },
  },
  {
    name: "home",
    href: "/(home)/home",
    newHref: "/(home)/new",
    section: { label: "Home", icon: "house", chosenIcon: "house.fill" },
  },
  {
    name: "projects",
    href: "/(projects)/projects",
    newHref: "/(projects)/new",
    section: {
      label: "Usage",
      icon: "chart.bar",
      chosenIcon: "chart.bar.fill",
    },
  },
] as const;

export const CHATS_TAB_INDEX = INBOX_TABS.findIndex((tab) => tab.name === "agents");

export const INBOX_TAB_ANCHORS = {
  agents: { anchor: "index" },
  home: { anchor: "home" },
  search: { anchor: "search" },
  projects: { anchor: "projects" },
} as const;

export const PRIMARY_TAB_ROUTES: ReadonlySet<string> = new Set<string>(
  Object.values(INBOX_TAB_ANCHORS).map((tab) => tab.anchor),
);
