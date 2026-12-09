import { Dimensions, Keyboard } from "react-native";
import { router } from "expo-router";
import type { Href } from "expo-router";
import type { SavedHost } from "../computers/connection.ts";
import { useHost } from "../computers/host-context.tsx";
import { openHost } from "../computers/host-actions.ts";
import { workspaceLayout } from "../workspace/workspace-layout.ts";
import type { Projects } from "../composer/projects.ts";
import type { WorkspaceId } from "./inbox-data.ts";
import { INBOX_TABS } from "./inbox-navigation.ts";
import { INBOX_TAB_PATHS } from "./inbox-show.ts";
import type { InboxShow } from "./inbox-show.ts";
import { useInboxTabNavigation } from "./inbox-tab-navigation.ts";

/** Everything the Inbox's toolbar, list, empty states and palette can do. */
export interface InboxActions {
  /** Opens New Agent, in `workspace` when given: in the active tab, or beside the Inbox on a wide window. */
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
  /** Switches to the tab that lists all chats, the active ones or the archived ones. */
  readonly show: (show: InboxShow) => void;
  readonly chooseProject: (project: WorkspaceId | undefined) => void;
  /** Goes back to every chat in every project. */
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
  const navigation = useInboxTabNavigation();

  const push = (href: Href) => {
    Keyboard.dismiss();
    router.push(href);
  };

  const show = (next: InboxShow) => {
    Keyboard.dismiss();
    router.navigate(INBOX_TAB_PATHS[next]);
  };

  return {
    startAgent: (workspace) => {
      if (workspace !== undefined && folders.kind === "ready") folders.choose(workspace);
      const wide = workspaceLayout(Dimensions.get("window").width).kind === "regular";

      if (wide) push("/new");
      else push(INBOX_TABS[navigation.current]?.newHref ?? "/(home)/new");
    },
    openSettings: () => push("/settings"),
    openConnection: () => push("/connection"),
    openPalette,
    retry: () => client.retry(),
    scanPairingCode: () => push("/scan"),
    addHost: () => push("/connect"),
    editHost: () => push(`/hosts/${host.id}`),
    switchHost: openHost,
    show,
    chooseProject,
    showAll: () => {
      show("all");
      chooseProject(undefined);
    },
  };
}
