import { Stack } from "expo-router/stack";
import { HostMenu } from "./host-menu.tsx";
import type { InboxActions } from "./inbox-actions.ts";
import type { Inbox } from "./inbox-data.ts";
import type { InboxSearch } from "./inbox-search.ts";

/**
 * An Inbox tab's bar: the host chip and native Search and Settings actions. Search opens the
 * command panel over the chats. On the Search tab the bar holds the system search field instead,
 * which the tab bar's search item opens.
 */
export function InboxToolbar({
  inbox,
  actions,
  search,
  hostMenu = true,
}: {
  inbox: Inbox;
  actions: InboxActions;
  /** The search field, only on the Search tab. */
  search: InboxSearch | undefined;
  hostMenu?: boolean;
}) {
  return (
    <>
      {hostMenu ? (
        <Stack.Toolbar placement="left">
          <Stack.Toolbar.View>
            <HostMenu status={inbox.status} copy={inbox.copy} actions={actions} />
          </Stack.Toolbar.View>
        </Stack.Toolbar>
      ) : null}
      <Stack.Toolbar placement="right">
        {search === undefined ? (
          <Stack.Toolbar.Button
            icon="magnifyingglass"
            accessibilityLabel="Search"
            onPress={actions.openPalette}
          />
        ) : null}
        <Stack.Toolbar.Button
          icon="gearshape"
          accessibilityLabel="Settings"
          onPress={actions.openSettings}
        />
      </Stack.Toolbar>
      {search === undefined ? null : (
        <Stack.SearchBar
          placeholder="Search chats"
          onCancelButtonPress={search.cancel}
          onChangeText={(event) => search.type(event.nativeEvent.text)}
        />
      )}
    </>
  );
}
