import { Keyboard } from "react-native";
import { router } from "expo-router";
import type { Href } from "expo-router";
import type { IdWorkspace } from "@nyte-ai/sdk/server";
import { openHost } from "../computers/host-actions.ts";
import type { Projects } from "../composer/projects.ts";
import { INBOX_TAB_PATHS } from "./inbox-show.ts";
import type { InboxShow } from "./inbox-show.ts";
import { INBOX_TAB } from "./inbox-navigation.ts";

export type InboxActions = ReturnType<typeof useInboxActions>;

export function openProject(workspace?: IdWorkspace) {
  Keyboard.dismiss();
  router.navigate(
    workspace === undefined
      ? "/spending"
      : { pathname: "/project/[id]", params: { id: workspace } },
    { withAnchor: true },
  );
}

function push(href: Href) {
  Keyboard.dismiss();
  router.push(href);
}

export function useInboxActions({
  folders,
  openPalette,
  chooseProject,
  setScope,
}: {
  folders: Projects;
  openPalette: () => void;
  chooseProject?: (project: IdWorkspace | undefined) => void;
  setScope?: (scope: "all" | "active") => void;
}) {
  const canStartAgent = (workspace?: IdWorkspace) =>
    workspace === undefined ||
    (folders.kind === "ready" && folders.available.some((folder) => folder.id === workspace));

  return {
    canStartAgent,
    startAgent(workspace?: IdWorkspace) {
      if (!canStartAgent(workspace)) return;
      if (workspace !== undefined && folders.kind === "ready") folders.choose(workspace);
      push(INBOX_TAB.newHref);
    },
    openSettings: () => push("/settings"),
    openConnection: () => push("/connection"),
    openUsage: () => openProject(),
    openPalette,
    scanPairingCode: () => push("/scan"),
    addHost: () => push("/connect"),
    switchHost: openHost,
    chooseProject: chooseProject ?? openProject,
    show(next: InboxShow) {
      Keyboard.dismiss();
      if (setScope && next !== "archived") setScope(next);
      else router.navigate(INBOX_TAB_PATHS[next]);
    },
  };
}
