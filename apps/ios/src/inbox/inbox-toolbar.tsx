import { Stack } from "expo-router/stack";
import type { IdWorkspace } from "@nyte-ai/sdk/server";
import { useTheme } from "../ui/theme.ts";
import { HostMenu } from "./host-menu.tsx";
import type { InboxActions } from "./inbox-actions.ts";
import type { Inbox } from "./inbox-data.ts";
import type { InboxSearch } from "./inbox-search.ts";

/** Folder selection narrows either scope. The eye changes scope with one tap. */
export function InboxToolbar({
  inbox,
  actions,
  search,
  primary,
  chatScope,
  workspace,
}: {
  inbox: Inbox;
  actions: InboxActions;
  search?: InboxSearch;
  primary: boolean;
  chatScope?: "all" | "active";
  workspace?: IdWorkspace;
}) {
  const theme = useTheme();
  const active = chatScope === "active";
  const selected = inbox.projects.find((project) => project.workspace === workspace);

  return (
    <>
      {primary ? (
        <Stack.Toolbar placement="left">
          <Stack.Toolbar.View>
            <HostMenu
              status={inbox.status}
              copy={inbox.copy}
              actions={actions}
              hasFilter={chatScope !== undefined}
            />
          </Stack.Toolbar.View>
        </Stack.Toolbar>
      ) : null}
      <Stack.Toolbar placement="right">
        {chatScope === undefined ? null : (
          <Stack.Toolbar.Menu
            icon={
              workspace === undefined
                ? "line.3.horizontal.decrease"
                : "line.3.horizontal.decrease.circle.fill"
            }
            tintColor={workspace === undefined ? theme.label : theme.link}
            accessibilityLabel={`Filter chats, ${selected?.name ?? "All folders"}`}
            accessibilityHint="Choose a folder or open archived chats"
          >
            <Stack.Toolbar.Label>Filter chats</Stack.Toolbar.Label>
            <Stack.Toolbar.MenuAction icon="archivebox" onPress={() => actions.show("archived")}>
              Archived chats
            </Stack.Toolbar.MenuAction>
            <Stack.Toolbar.Menu inline>
              <Stack.Toolbar.MenuAction
                isOn={workspace === undefined}
                onPress={() => actions.chooseProject(undefined)}
              >
                All folders
              </Stack.Toolbar.MenuAction>
              {inbox.projects.map((project) => (
                <Stack.Toolbar.MenuAction
                  key={project.workspace}
                  isOn={workspace === project.workspace}
                  onPress={() => actions.chooseProject(project.workspace)}
                >
                  {project.name}
                </Stack.Toolbar.MenuAction>
              ))}
            </Stack.Toolbar.Menu>
          </Stack.Toolbar.Menu>
        )}
        {chatScope === undefined ? null : (
          <Stack.Toolbar.Button
            icon={active ? "eye.fill" : "eye"}
            selected={active}
            tintColor={active ? theme.link : theme.label}
            accessibilityLabel="Active chats only"
            accessibilityHint={active ? "Show all chats" : "Show active chats"}
            onPress={() => actions.show(active ? "all" : "active")}
          >
            Active chats only
          </Stack.Toolbar.Button>
        )}
        {chatScope === undefined ? (
          <Stack.Toolbar.Button
            icon="square.and.pencil"
            accessibilityLabel="New chat"
            disabled={!actions.canStartAgent(workspace)}
            variant="prominent"
            tintColor={theme.selectedAccent}
            separateBackground
            onPress={() => actions.startAgent(workspace)}
          >
            New chat
          </Stack.Toolbar.Button>
        ) : null}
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
