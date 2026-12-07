import { Stack } from "expo-router/stack";
import { HostMenu } from "./host-menu.tsx";
import type { InboxActions } from "./inbox-actions.ts";
import type { Inbox } from "./inbox-data.ts";
import type { InboxSearch } from "./inbox-search.ts";

/**
 * An Inbox tab's bar: the host chip, whose menu also opens Settings, and Search, which opens the
 * command palette over the chats. On the Search tab the bar holds the system search field instead,
 * which the tab bar's search item opens.
 */
export function InboxToolbar({
  inbox,
  actions,
  search,
}: {
  inbox: Inbox;
  actions: InboxActions;
  /** The search field, only on the Search tab. */
  search: InboxSearch | undefined;
}) {
  return (
    <>
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.View>
          <HostMenu status={inbox.status} copy={inbox.copy} actions={actions} />
        </Stack.Toolbar.View>
      </Stack.Toolbar>
      {search === undefined ? (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Button
            icon="magnifyingglass"
            accessibilityLabel="Search"
            onPress={actions.openPalette}
          />
        </Stack.Toolbar>
      ) : (
        <Stack.SearchBar
          placeholder="Search chats"
          onCancelButtonPress={search.cancel}
          onChangeText={(event) => search.type(event.nativeEvent.text)}
        />
      )}
    </>
  );
}
