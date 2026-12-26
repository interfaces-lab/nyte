import { Stack } from "expo-router/stack";
import type { IdWorkspace } from "@nyte-ai/sdk/server";
import { useTheme } from "../ui/theme.ts";
import { HostMenu } from "./host-menu.tsx";
import type { InboxActions } from "./inbox-actions.ts";

export function InboxToolbar({
  actions,
  workspace,
  home,
}: {
  actions: InboxActions;
  workspace?: IdWorkspace;
  home?: { readonly connection: string; readonly collapseAll: () => void };
}) {
  const theme = useTheme();

  if (home === undefined) {
    return (
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button
          icon="square.and.pencil"
          accessibilityLabel="New chat"
          disabled={!actions.canStartAgent(workspace)}
          variant="prominent"
          tintColor={theme.accent}
          separateBackground
          onPress={() => actions.startAgent(workspace)}
        >
          New chat
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
    );
  }

  return (
    <>
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.View>
          <HostMenu actions={actions} />
        </Stack.Toolbar.View>
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Menu
          icon="ellipsis"
          tintColor={theme.label}
          accessibilityLabel="More"
          accessibilityHint="Connection, usage, archived chats and folders"
        >
          <Stack.Toolbar.Label>More</Stack.Toolbar.Label>
          <Stack.Toolbar.MenuAction
            icon="network"
            subtitle={home.connection}
            onPress={actions.openConnection}
          >
            Connection
          </Stack.Toolbar.MenuAction>
          <Stack.Toolbar.MenuAction icon="chart.bar" onPress={actions.openUsage}>
            Usage
          </Stack.Toolbar.MenuAction>
          <Stack.Toolbar.MenuAction icon="archivebox" onPress={() => actions.show("archived")}>
            Archived Chats
          </Stack.Toolbar.MenuAction>
          <Stack.Toolbar.Menu inline>
            <Stack.Toolbar.MenuAction
              icon="arrow.down.and.line.horizontal.and.arrow.up"
              onPress={home.collapseAll}
            >
              Collapse All Folders
            </Stack.Toolbar.MenuAction>
          </Stack.Toolbar.Menu>
        </Stack.Toolbar.Menu>
      </Stack.Toolbar>
    </>
  );
}
