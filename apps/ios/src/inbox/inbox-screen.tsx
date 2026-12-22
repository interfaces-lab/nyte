import { useState } from "react";
import { router, useIsFocused } from "expo-router";
import { Stack } from "expo-router/stack";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { IdWorkspace } from "@nyte-ai/sdk/server";
import { ComposerTab } from "../composer/new-agent-screen.tsx";
import { DrawerSwipeArea } from "../ui/drawer.tsx";
import { BottomChrome, useReadingColumn } from "../ui/layout.tsx";
import { space } from "../ui/theme.ts";
import { useKeyCommand } from "../ui/key-commands.ts";
import { CommandPalette, useCommandPalette } from "./command-palette.tsx";
import { ComposerFoldProvider } from "./composer-fold.tsx";
import { HomeBar, homeBarReserve } from "./home-bar.tsx";
import { useInboxActions } from "./inbox-actions.ts";
import { useInbox } from "./inbox-data.ts";
import { InboxList } from "./inbox-list.tsx";
import type { InboxShow } from "./inbox-show.ts";
import { InboxToolbar } from "./inbox-toolbar.tsx";

export function InboxScreen({ show, composer = false }: { show: InboxShow; composer?: boolean }) {
  const shown = useIsFocused();
  const insets = useSafeAreaInsets();
  const width = useReadingColumn().width - space.gutter * 2;
  const palette = useCommandPalette(shown);
  const [project, setProject] = useState<IdWorkspace>();
  const inbox = useInbox({ search: "", project, show, seekMatches: shown });

  const actions = useInboxActions({
    folders: inbox.folders,
    setScope: composer
      ? (scope) => router.setParams({ active: scope === "active" ? "1" : "0" })
      : undefined,
    openPalette: palette.show,
    chooseProject: setProject,
  });

  useKeyCommand("newAgent", shown ? () => actions.startAgent(project) : undefined);

  const list = <InboxList inbox={inbox} actions={actions} />;
  const page = (
    <>
      {show === "archived" ? (
        <Stack.Screen options={{ title: "Archived chats" }} />
      ) : (
        <InboxToolbar
          inbox={inbox}
          actions={actions}
          workspace={project}
          primary={composer}
          chatScope={composer ? show : undefined}
        />
      )}
      {composer ? <DrawerSwipeArea active={shown && !palette.open}>{list}</DrawerSwipeArea> : list}
      <CommandPalette palette={palette} inbox={inbox} actions={actions} show={show} />
    </>
  );

  if (!composer) return page;

  return (
    <BottomChrome value={homeBarReserve(insets.bottom)}>
      <ComposerFoldProvider width={width}>
        <ComposerTab>{page}</ComposerTab>
        <HomeBar width={width} onSettings={actions.openSettings} onSearch={palette.show} />
      </ComposerFoldProvider>
    </BottomChrome>
  );
}
