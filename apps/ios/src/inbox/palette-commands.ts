import type { SFSymbol } from "expo-symbols";
import type { SavedHost } from "../computers/connection.ts";
import type { InboxActions } from "./inbox-actions.ts";
import type { Inbox } from "./inbox-data.ts";
import type { InboxShow } from "./inbox-show.ts";

export interface PaletteCommand {
  readonly key: string;
  readonly label: string;
  readonly icon: SFSymbol;
  /** What kind of thing the command acts on, such as "Host". */
  readonly kind?: string;
  readonly run: () => void;
}

/** The command palette's commands, in the order it lists them. */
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
  show: InboxShow;
}): readonly PaletteCommand[] {
  const startable = new Set(
    inbox.folders.kind === "ready" ? inbox.folders.available.map((project) => project.id) : [],
  );

  const live = inbox.status.kind === "live" || inbox.status.kind === "syncing";

  const newAgentIn = inbox.projects
    .filter((project) => startable.has(project.workspace))
    .map((project): PaletteCommand => ({
      key: `new/${project.workspace}`,
      label: `New Agent in ${project.name}`,
      icon: "square.and.pencil",
      run: () => actions.startAgent(project.workspace),
    }));

  const switchHost = hosts
    .filter((saved) => saved.id !== host.id)
    .map((saved): PaletteCommand => ({
      key: `host/${saved.id}`,
      label: `Switch to ${saved.name}`,
      icon: "desktopcomputer",
      kind: "Host",
      run: () => actions.switchHost(saved),
    }));

  const retry: readonly PaletteCommand[] = live
    ? []
    : [
        {
          key: "retry",
          label: `Reconnect to ${host.name}`,
          icon: "arrow.clockwise",
          run: actions.retry,
        },
      ];

  return [
    { key: "new", label: "New Agent", icon: "square.and.pencil", run: () => actions.startAgent() },
    ...newAgentIn,
    ...switchHost,
    show === "active"
      ? { key: "all", label: "Show All Agents", icon: "tray.full", run: () => actions.show("all") }
      : {
          key: "active",
          label: "Show Only Active Agents",
          icon: "bolt.fill",
          run: () => actions.show("active"),
        },
    show === "archived"
      ? { key: "all", label: "Show All Agents", icon: "tray.full", run: () => actions.show("all") }
      : {
          key: "archived",
          label: "Show Archived Agents",
          icon: "archivebox",
          run: () => actions.show("archived"),
        },
    {
      key: "scan",
      label: "Scan Pairing Code",
      icon: "qrcode.viewfinder",
      run: actions.scanPairingCode,
    },
    { key: "add", label: "Add Host by Address", icon: "plus", run: actions.addHost },
    ...retry,
    { key: "settings", label: "Open Settings", icon: "gearshape.fill", run: actions.openSettings },
  ];
}
