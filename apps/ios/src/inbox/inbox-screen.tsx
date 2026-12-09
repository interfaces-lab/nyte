import { useState } from "react";
import { Stack } from "expo-router/stack";
import { ComposerTab } from "../composer/new-agent-screen.tsx";
import { useHost } from "../computers/host-context.tsx";
import { useDrawer } from "../ui/drawer.tsx";
import { useKeyCommand } from "../ui/key-commands.ts";
import { useTheme } from "../ui/theme.ts";
import { useShown } from "../workspace/pane.ts";
import { CommandPalette } from "./command-palette.tsx";
import { useInboxActions } from "./inbox-actions.ts";
import { useInbox } from "./inbox-data.ts";
import type { WorkspaceId } from "./inbox-data.ts";
import { InboxList } from "./inbox-list.tsx";
import { useInboxSearch } from "./inbox-search.ts";
import type { InboxShow } from "./inbox-show.ts";
import { InboxToolbar } from "./inbox-toolbar.tsx";
import { paletteCommands } from "./palette-commands.ts";
import { useSessionActions } from "./session-actions.ts";
import { SessionRowContext } from "./session-row.tsx";

/**
 * One Inbox tab: the active host's chats in a card per workspace, on the shared canvas, live while
 * the host answers and saved while it doesn't. `show` is the tab's: all chats, the active ones or
 * the archived ones. The Search tab is `searchable`, and lists what its search field finds. With
 * `composer`, as Chats has, New Agent's composer docks above the tab bar.
 */
export function InboxScreen({
  show,
  searchable = false,
  composer = false,
}: {
  show: InboxShow;
  searchable?: boolean;
  composer?: boolean;
}) {
  const { host, hosts } = useHost();
  const theme = useTheme();
  const shown = useShown();
  const drawer = useDrawer();
  const search = useInboxSearch();
  const [project, setProject] = useState<WorkspaceId>();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const filter = { search: searchable ? search.query : "", project, show };
  const inbox = useInbox(filter);
  const sessionActions = useSessionActions(inbox.status);

  const actions = useInboxActions({
    folders: inbox.folders,
    openPalette: () => {
      if (drawer?.open === true) drawer.hide(true);
      setPaletteOpen(true);
    },
    chooseProject: setProject,
  });

  useKeyCommand("newAgent", shown ? () => actions.startAgent() : undefined);

  useKeyCommand("palette", shown ? actions.openPalette : undefined);

  const page = (
    <>
      <Stack.Screen options={{ contentStyle: { backgroundColor: theme.paper } }} />
      <InboxToolbar
        inbox={inbox}
        actions={actions}
        search={searchable ? search : undefined}
        workspace={project}
      />
      <SessionRowContext
        value={{ now: inbox.now, staleSince: inbox.staleSince, actions: sessionActions }}
      >
        <InboxList inbox={inbox} filter={filter} actions={actions} />
      </SessionRowContext>
      <CommandPalette
        open={paletteOpen}
        sessions={inbox.sessions}
        staleSince={inbox.staleSince}
        commands={paletteCommands({ inbox, actions, host, hosts, show })}
        onClose={() => setPaletteOpen(false)}
      />
    </>
  );

  return composer ? <ComposerTab>{page}</ComposerTab> : page;
}
