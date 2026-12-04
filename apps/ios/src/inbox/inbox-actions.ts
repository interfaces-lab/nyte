import { Keyboard } from "react-native";
import { router } from "expo-router";
import type { Href } from "expo-router";
import type { SavedHost } from "../computers/connection.ts";
import { useHost } from "../computers/host-context.tsx";
import { openHost } from "../computers/host-actions.ts";
import type { Projects } from "../composer/projects.ts";
import type { WorkspaceId } from "./inbox-data.ts";

/** Everything the Inbox's toolbar, list, empty states and palette can do. */
export interface InboxActions {
  /** Opens New Agent, in `workspace` when given. */
  readonly startAgent: (workspace?: WorkspaceId) => void;
  readonly openSettings: () => void;
  /** Opens the Connection sheet, which the status line explains. */
  readonly openConnection: () => void;
  readonly openPalette: () => void;
  readonly retry: () => void;
  readonly scanPairingCode: () => void;
  readonly addHost: () => void;
  readonly editHost: () => void;
  readonly switchHost: (host: SavedHost) => void;
  readonly setActiveOnly: (activeOnly: boolean) => void;
  readonly chooseProject: (project: WorkspaceId | undefined) => void;
  /** Clears both filters. */
  readonly showAll: () => void;
}

export function useInboxActions({
  folders,
  openPalette,
  chooseProject,
}: {
  folders: Projects;
  openPalette: () => void;
  chooseProject: (project: WorkspaceId | undefined) => void;
}): InboxActions {
  const { client, host } = useHost();

  const push = (href: Href) => {
    Keyboard.dismiss();
    router.push(href);
  };

  const setActiveOnly = (activeOnly: boolean) =>
    router.setParams({ active: activeOnly ? "1" : undefined });

  return {
    startAgent: (workspace) => {
      if (workspace !== undefined && folders.kind === "ready") folders.choose(workspace);
      push("/new");
    },
    openSettings: () => push("/settings"),
    openConnection: () => push("/connection"),
    openPalette,
    retry: () => client.retry(),
    scanPairingCode: () => push("/scan"),
    addHost: () => push("/connect"),
    editHost: () => push(`/hosts/${host.id}`),
    switchHost: openHost,
    setActiveOnly,
    chooseProject,
    showAll: () => {
      setActiveOnly(false);
      chooseProject(undefined);
    },
  };
}
