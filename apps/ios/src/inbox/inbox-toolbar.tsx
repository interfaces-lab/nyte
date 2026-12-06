import { Stack } from "expo-router/stack";
import { useTheme } from "../ui/theme.ts";
import { HostMenu } from "./host-menu.tsx";
import type { InboxActions } from "./inbox-actions.ts";
import type { Inbox, InboxFilter } from "./inbox-data.ts";
import type { InboxSearch } from "./inbox-search.ts";

/**
 * An Inbox tab's bar, all native items: the host chip on the left; the project filter and New Agent
 * on the right. The tab bar below picks which chats the tab lists. The Search tab's bar holds the
 * search field, which the tab bar's search item opens.
 */
export function InboxToolbar({
  inbox,
  filter,
  search,
  actions,
}: {
  inbox: Inbox;
  filter: InboxFilter;
  /** The search field, only on the Search tab. */
  search: InboxSearch | undefined;
  actions: InboxActions;
}) {
  const theme = useTheme();

  return (
    <>
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.View>
          <HostMenu status={inbox.status} copy={inbox.copy} actions={actions} />
        </Stack.Toolbar.View>
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        {projectMenu({ inbox, filter, actions, accent: theme.selectedAccent })}
        <Stack.Toolbar.Button
          icon="square.and.pencil"
          accessibilityLabel="New agent"
          onPress={() => actions.startAgent(filter.project)}
        />
      </Stack.Toolbar>
      {search === undefined ? null : (
        <Stack.SearchBar
          placeholder="Search agents"
          onFocus={search.begin}
          onCancelButtonPress={search.cancel}
          onChangeText={(event) => search.type(event.nativeEvent.text)}
        />
      )}
    </>
  );
}

// WARNING: a function, not a component: a header toolbar keeps only children typed exactly as a `Stack.Toolbar` item.
function projectMenu({
  inbox,
  filter,
  actions,
  accent,
}: {
  inbox: Inbox;
  filter: InboxFilter;
  actions: InboxActions;
  accent: string;
}) {
  const chosen = filter.project !== undefined;

  return (
    <Stack.Toolbar.Menu
      icon="line.3.horizontal.decrease"
      accessibilityLabel={chosen ? "Filter by project, on" : "Filter by project"}
      variant={chosen ? "prominent" : "plain"}
      tintColor={chosen ? accent : undefined}
      hidden={inbox.projects.length < 2 && !chosen}
    >
      <Stack.Toolbar.MenuAction
        icon="square.grid.2x2"
        isOn={!chosen}
        onPress={() => actions.chooseProject(undefined)}
      >
        All Projects
      </Stack.Toolbar.MenuAction>
      <Stack.Toolbar.Menu inline title="Projects">
        {inbox.projects.map((project) => (
          <Stack.Toolbar.MenuAction
            key={project.workspace}
            icon="folder"
            isOn={filter.project === project.workspace}
            onPress={() => actions.chooseProject(project.workspace)}
          >
            {project.name}
          </Stack.Toolbar.MenuAction>
        ))}
      </Stack.Toolbar.Menu>
    </Stack.Toolbar.Menu>
  );
}
