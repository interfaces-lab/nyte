import type { ChatsRow } from "@nyte-ai/sdk/server";
import { chatDisplayTitle } from "@nyte-ai/sdk/view";
import type { ChatMarks, TaskState } from "@nyte-ai/sdk/view";
import type { SFSymbol } from "expo-symbols";
import type { TileTint } from "../ui/theme.ts";
import type { SavedHost } from "@nyte-ai/sdk/connect";
import { projectName } from "../composer/projects.ts";
import type { InboxActions } from "./inbox-actions.ts";
import type { Inbox, Paging } from "./inbox-data.ts";
import type { InboxShow } from "./inbox-show.ts";

type CommandGroup = "Quick actions" | "Chat views" | "Start in folder" | "Hosts" | "Developer";

export interface PaletteCommand {
  readonly group: CommandGroup;
  readonly key: string;
  readonly label: string;
  readonly icon: SFSymbol;
  readonly tile: TileTint;
  readonly run: () => void;
}

const VIEWS = {
  all: { label: "All chats", icon: "message.fill" },
  active: { label: "Active chats", icon: "eye.fill" },
  archived: { label: "Archived chats", icon: "archivebox.fill" },
} as const satisfies Record<InboxShow, { label: string; icon: SFSymbol }>;

export function paletteCommands({
  inbox,
  actions,
  host,
  hosts,
  show,
}: {
  inbox: Inbox;
  actions: InboxActions;
  host: SavedHost;
  hosts: readonly SavedHost[];
  show?: InboxShow;
}): readonly PaletteCommand[] {
  const folders = inbox.folders.kind === "ready" ? inbox.folders.available : [];
  const views: InboxShow[] = ["active", "all", "archived"];

  return [
    {
      group: "Quick actions",
      key: "new",
      label: "New Agent",
      icon: "square.and.pencil",
      tile: "blue",
      run: () => actions.startAgent(),
    },
    {
      group: "Quick actions",
      key: "settings",
      label: "Settings",
      icon: "gearshape.fill",
      tile: "gray",
      run: actions.openSettings,
    },
    ...views
      .filter((view) => view !== show)
      .map((view): PaletteCommand => ({
        group: "Chat views",
        key: view,
        ...VIEWS[view],
        tile: "indigo",
        run: () => actions.show(view),
      })),
    ...folders.map((project): PaletteCommand => ({
      group: "Start in folder",
      key: `new/${project.id}`,
      label: projectName(project),
      icon: "folder.fill",
      tile: "blue",
      run: () => actions.startAgent(project.id),
    })),
    ...hosts
      .filter((saved) => saved.id !== host.id)
      .map((saved): PaletteCommand => ({
        group: "Hosts",
        key: `host/${saved.id}`,
        label: `Switch to ${saved.name}`,
        icon: "desktopcomputer",
        tile: "blue",
        run: () => actions.switchHost(saved),
      })),
    {
      group: "Hosts",
      key: "scan",
      label: "Scan Pairing Code",
      icon: "qrcode.viewfinder",
      tile: "teal",
      run: actions.scanPairingCode,
    },
    {
      group: "Hosts",
      key: "add",
      label: "Add Host by Address",
      icon: "plus",
      tile: "green",
      run: actions.addHost,
    },
  ];
}

export type PaletteItem =
  | {
      readonly kind: "header";
      readonly key: string;
      readonly title: string;
      readonly first: boolean;
    }
  | {
      readonly kind: "chat";
      readonly key: string;
      readonly row: ChatsRow;
      readonly mark: TaskState;
    }
  | { readonly kind: "command"; readonly key: string; readonly command: PaletteCommand }
  | {
      readonly kind: "more";
      readonly key: string;
      readonly loading: boolean;
      readonly label: string;
    };

export function commandLabel(command: PaletteCommand): string {
  return command.group === "Start in folder" ? `New agent in ${command.label}` : command.label;
}

export function paletteItems({
  query,
  sessions,
  marks,
  commands,
  paging,
}: {
  query: string;
  sessions: readonly ChatsRow[];
  marks: ChatMarks;
  commands: readonly PaletteCommand[];
  paging: Paging;
}): readonly PaletteItem[] {
  const needle = query.trim().toLowerCase();
  const chats =
    needle === ""
      ? sessions.slice(0, 5)
      : sessions.filter((row) => chatDisplayTitle(row).toLowerCase().includes(needle));
  const items: PaletteItem[] = [];
  const header = (title: string) => {
    items.push({ kind: "header", key: `header/${title}`, title, first: items.length === 0 });
  };

  const groups = new Map<CommandGroup, PaletteCommand[]>();
  for (const command of commands) {
    if (!commandLabel(command).toLowerCase().includes(needle)) continue;
    const group = groups.get(command.group);
    if (group) group.push(command);
    else groups.set(command.group, [command]);
  }

  const appendGroup = (title: CommandGroup, matches: PaletteCommand[]) => {
    header(title);
    for (const command of matches) {
      items.push({ kind: "command", key: `command/${command.key}`, command });
    }
  };

  const quick = groups.get("Quick actions");
  if (needle === "" && quick) {
    appendGroup("Quick actions", quick);
    groups.delete("Quick actions");
  }
  if (chats.length > 0) {
    header(needle === "" ? "Active chats" : "Chats");
    for (const row of chats) {
      items.push({ kind: "chat", key: `chat/${row.id}`, row, mark: marks(row) });
    }
  }
  const loading = paging === "loading" && (chats.length > 0 || groups.size === 0);
  if (needle !== "" && (loading || paging === "more" || paging === "retry")) {
    const label = loading
      ? "Loading chats…"
      : paging === "retry"
        ? "Retry chat search"
        : "Load more chats";
    items.push({ kind: "more", key: "more/chats", loading, label });
  }
  for (const [title, matches] of groups) appendGroup(title, matches);
  return items;
}
