import type { HomeSection } from "./home-tray.tsx";

export const INBOX_TABS = [
  {
    name: "home",
    href: "/(home)",
    path: "/",
    newHref: "/(home)/new",
    section: { label: "Home", icon: "house", chosenIcon: "house.fill" },
  },
  {
    name: "agents",
    href: "/(agents)/agents",
    path: "/agents",
    newHref: "/(agents)/new",
    section: {
      label: "Chats",
      icon: "bubble.left.and.bubble.right",
      chosenIcon: "bubble.left.and.bubble.right.fill",
    },
  },
  {
    name: "projects",
    href: "/(projects)/projects",
    path: "/projects",
    newHref: "/(projects)/new",
    section: {
      label: "Projects",
      icon: "square.stack.3d.up",
      chosenIcon: "square.stack.3d.up.fill",
    },
  },
] as const satisfies readonly {
  name: string;
  href: string;
  path: string;
  newHref: string;
  section: HomeSection;
}[];

export const INBOX_TAB_ANCHORS = {
  home: { anchor: "index" },
  agents: { anchor: "agents" },
  search: { anchor: "search" },
  projects: { anchor: "projects" },
} as const;
