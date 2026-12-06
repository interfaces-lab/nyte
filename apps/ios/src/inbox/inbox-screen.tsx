import { useState } from "react";
import { useHost } from "../computers/host-context.tsx";
import { useKeyCommand } from "../ui/key-commands.ts";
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
 * One Inbox tab: the active host's chats by project, live while the host answers and saved while
 * it doesn't. `show` is the tab's: all chats, the active ones or the archived ones. The Search tab
 * is `searchable`, and lists what its field finds.
 */
export function InboxScreen({
  show,
  searchable = false,
}: {
  show: InboxShow;
  searchable?: boolean;
}) {
  const { host, hosts } = useHost();
  const shown = useShown();
  const search = useInboxSearch();
  const [project, setProject] = useState<WorkspaceId>();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const filter = { search: searchable ? search.query : "", project, show };
  const inbox = useInbox(filter);
  const sessionActions = useSessionActions(inbox.status);

  const actions = useInboxActions({
    folders: inbox.folders,
    openPalette: () => setPaletteOpen(true),
    chooseProject: setProject,
  });

  useKeyCommand("newAgent", shown ? () => actions.startAgent() : undefined);

  useKeyCommand("palette", shown ? actions.openPalette : undefined);

  return (
    <>
      <InboxToolbar
        inbox={inbox}
        filter={filter}
        search={searchable ? search : undefined}
        actions={actions}
      />
      <SessionRowContext
        value={{ now: inbox.now, staleSince: inbox.staleSince, actions: sessionActions }}
      >
        <InboxList inbox={inbox} filter={filter} actions={actions} />
      </SessionRowContext>
      <CommandPalette
        open={paletteOpen}
        sessions={inbox.sessions}
        commands={paletteCommands({ inbox, actions, host, hosts, show })}
        onClose={() => setPaletteOpen(false)}
      />
    </>
  );
}
