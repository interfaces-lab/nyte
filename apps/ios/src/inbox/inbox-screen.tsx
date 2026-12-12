import { useState } from "react";
import { router } from "expo-router";
import { Stack } from "expo-router/stack";
import { ComposerTab } from "../composer/new-agent-screen.tsx";
import { DrawerSwipeArea } from "../ui/drawer.tsx";
import { useKeyCommand } from "../ui/key-commands.ts";
import { useTheme } from "../ui/theme.ts";
import { useShown } from "../workspace/pane.ts";
import { CommandPalette, useCommandPalette } from "./command-palette.tsx";
import { useInboxActions } from "./inbox-actions.ts";
import { useInbox } from "./inbox-data.ts";
import type { WorkspaceId } from "./inbox-data.ts";
import { InboxList } from "./inbox-list.tsx";
import { useInboxSearch } from "./inbox-search.ts";
import type { InboxShow } from "./inbox-show.ts";
import { InboxToolbar } from "./inbox-toolbar.tsx";

/**
 * The route owns the scope so a deep link, the eye and the palette all select the same list.
 * The folder filter stays local to Chats and survives a change of scope.
 */
export function InboxScreen({
  show,
  searchable,
  composer,
}: {
  show: InboxShow;
  searchable?: boolean;
  composer?: boolean;
}) {
  const theme = useTheme();
  const shown = useShown();
  const palette = useCommandPalette(shown);
  const search = useInboxSearch();
  const [project, setProject] = useState<WorkspaceId>();
  const filter = {
    search: searchable ? search.query : "",
    project,
    show,
    seekMatches: shown,
  };
  const inbox = useInbox(filter);

  const actions = useInboxActions({
    folders: inbox.folders,
    setScope: composer
      ? (scope) => router.setParams({ active: scope === "active" ? "1" : "0" })
      : undefined,
    openPalette: palette.show,
    chooseProject: setProject,
  });

  useKeyCommand("newAgent", shown ? () => actions.startAgent(project) : undefined);

  const primary = composer === true || searchable === true;
  const list = <InboxList inbox={inbox} actions={actions} />;
  const page = (
    <>
      <Stack.Screen options={{ contentStyle: { backgroundColor: theme.paper } }} />
      <InboxToolbar
        inbox={inbox}
        actions={actions}
        search={searchable ? search : undefined}
        workspace={project}
        primary={primary}
        chatScope={composer && show !== "archived" ? show : undefined}
      />
      {primary ? <DrawerSwipeArea active={shown && !palette.open}>{list}</DrawerSwipeArea> : list}
      <CommandPalette palette={palette} inbox={inbox} actions={actions} show={show} />
    </>
  );

  return composer ? <ComposerTab>{page}</ComposerTab> : page;
}
