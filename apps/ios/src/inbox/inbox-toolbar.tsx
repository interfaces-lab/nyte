import { Stack } from "expo-router/stack";
import { space, useTheme } from "../ui/theme.ts";
import { HostMenu } from "./host-menu.tsx";
import type { InboxActions } from "./inbox-actions.ts";
import type { Inbox, InboxFilter } from "./inbox-data.ts";
import type { InboxSearch } from "./inbox-search.ts";

/**
 * The Inbox's bars, all native items: the host chip and New Agent on top; Settings, search, the
 * project filter and the active filter below. While searching, only the search field stays.
 */
export function InboxToolbar({
  inbox,
  filter,
  search,
  actions,
}: {
  inbox: Inbox;
  filter: InboxFilter;
  search: InboxSearch;
  actions: InboxActions;
}) {
  const theme = useTheme();
  const projectName = inbox.projects.find((project) => project.workspace === filter.project)?.name;
  const projectChosen = filter.project !== undefined;

  return (
    <>
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.View>
          <HostMenu status={inbox.status} copy={inbox.copy} actions={actions} />
        </Stack.Toolbar.View>
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button
          icon="square.and.pencil"
          accessibilityLabel="New agent"
          onPress={() => actions.startAgent()}
        />
      </Stack.Toolbar>
      <Stack.SearchBar
        placeholder={projectName === undefined ? "Search agents" : `Search ${projectName}`}
        onFocus={search.begin}
        onCancelButtonPress={search.cancel}
        onChangeText={(event) => search.type(event.nativeEvent.text)}
      />
      <Stack.Toolbar placement="bottom">
        <Stack.Toolbar.Button
          icon="gearshape.fill"
          accessibilityLabel="Settings"
          hidden={search.searching}
          onPress={actions.openSettings}
        />
        <Stack.Toolbar.Spacer />
        <Stack.Toolbar.SearchBarSlot />
        <Stack.Toolbar.Spacer width={space.control} />
        <Stack.Toolbar.Menu
          icon="line.3.horizontal.decrease"
          accessibilityLabel="Filter by project"
          variant={projectChosen ? "prominent" : "plain"}
          tintColor={projectChosen ? theme.selectedAccent : undefined}
          hidden={search.searching}
        >
          <Stack.Toolbar.MenuAction
            isOn={!projectChosen}
            onPress={() => actions.chooseProject(undefined)}
          >
            All Projects
          </Stack.Toolbar.MenuAction>
          <Stack.Toolbar.Menu inline>
            {inbox.projects.map((project) => (
              <Stack.Toolbar.MenuAction
                key={project.workspace}
                icon="folder.fill"
                isOn={filter.project === project.workspace}
                onPress={() => actions.chooseProject(project.workspace)}
              >
                {project.name}
              </Stack.Toolbar.MenuAction>
            ))}
          </Stack.Toolbar.Menu>
        </Stack.Toolbar.Menu>
        <Stack.Toolbar.Button
          icon="eye.fill"
          accessibilityLabel="Show only active agents"
          selected={filter.activeOnly}
          variant={filter.activeOnly ? "prominent" : "plain"}
          tintColor={filter.activeOnly ? theme.selectedAccent : undefined}
          hidden={search.searching}
          onPress={() => actions.setActiveOnly(!filter.activeOnly)}
        />
      </Stack.Toolbar>
    </>
  );
}
