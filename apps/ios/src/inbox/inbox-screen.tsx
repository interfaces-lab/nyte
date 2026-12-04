import { useState } from "react";
import { useIsFocused } from "expo-router";
import { useHost } from "../computers/host-context.tsx";
import { useKeyCommand } from "../ui/key-commands.ts";
import { CommandPalette } from "./command-palette.tsx";
import { useInboxActions } from "./inbox-actions.ts";
import { useInbox } from "./inbox-data.ts";
import type { WorkspaceId } from "./inbox-data.ts";
import { InboxList } from "./inbox-list.tsx";
import { useInboxSearch } from "./inbox-search.ts";
import { InboxToolbar } from "./inbox-toolbar.tsx";
import { paletteCommands } from "./palette-commands.ts";
import { useSessionActions } from "./session-actions.ts";
import { SessionRowContext } from "./session-row.tsx";

/**
 * The Inbox: every chat on the active host by project, live while the host answers and saved while
 * it doesn't. `activeOnly` comes from the route, so a link such as Siri's can open it filtered.
 */
export function InboxScreen({ activeOnly }: { activeOnly: boolean }) {
  const { host, hosts } = useHost();
  const focused = useIsFocused();
  const search = useInboxSearch();
  const [project, setProject] = useState<WorkspaceId>();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const filter = { search: search.query, project, activeOnly };
  const inbox = useInbox(filter);
  const sessionActions = useSessionActions(inbox.status);

  const actions = useInboxActions({
    folders: inbox.folders,
    openPalette: () => setPaletteOpen(true),
    chooseProject: setProject,
  });

  useKeyCommand("newAgent", focused ? () => actions.startAgent() : undefined);

  useKeyCommand("palette", focused ? actions.openPalette : undefined);

  return (
    <>
      <InboxToolbar inbox={inbox} filter={filter} search={search} actions={actions} />
      <SessionRowContext
        value={{ now: inbox.now, staleSince: inbox.staleSince, actions: sessionActions }}
      >
        <InboxList inbox={inbox} actions={actions} />
      </SessionRowContext>
      <CommandPalette
        open={paletteOpen}
        sessions={inbox.sessions}
        commands={paletteCommands({ inbox, actions, host, hosts, activeOnly })}
        onClose={() => setPaletteOpen(false)}
      />
    </>
  );
}
