import { useState } from "react";
import { router, useIsFocused } from "expo-router";
import { Stack } from "expo-router/stack";
import { useMMKVString } from "react-native-mmkv";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { IdWorkspace } from "@nyte-ai/sdk/server";
import { ComposerTab } from "../composer/new-agent-screen.tsx";
import { useHost } from "../computers/host-context.tsx";
import { tailnetSignInLabel } from "../computers/tailnet-sign-in.ts";
import { DrawerSwipeArea } from "../ui/drawer.tsx";
import { BottomChrome, useReadingColumn } from "../ui/layout.tsx";
import { space, useTheme } from "../ui/theme.ts";
import { useKeyCommand } from "../ui/key-commands.ts";
import { CommandPalette, useCommandPalette } from "./command-palette.tsx";
import { ComposerFoldProvider } from "./composer-fold.tsx";
import { NO_FOLDER_KEY } from "./folder-groups.ts";
import { HomeBar, homeBarReserve } from "./home-bar.tsx";
import { createHomeBarScroll } from "./home-bar-scroll.ts";
import { useInboxActions } from "./inbox-actions.ts";
import { useInbox } from "./inbox-data.ts";
import { InboxList } from "./inbox-list.tsx";
import type { InboxShow } from "./inbox-show.ts";
import { InboxToolbar } from "./inbox-toolbar.tsx";

const FOLDED_KEY = "home.folded";

/** Shows the inbox or archive, keeping the home controls scoped to this screen. */
export function InboxScreen({ show, composer = false }: { show: InboxShow; composer?: boolean }) {
  const shown = useIsFocused();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const width = useReadingColumn().width - space.gutter * 2;
  const palette = useCommandPalette(shown);
  const [stored, saveFolded] = useMMKVString(FOLDED_KEY, useHost().store.data);
  const folded = new Set(stored?.split("\n"));
  const [project, setProject] = useState<IdWorkspace>();
  const [bar] = useState(createHomeBarScroll);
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

  const list = (
    <InboxList
      inbox={inbox}
      actions={actions}
      folds={
        composer
          ? {
              folded,
              toggle: (key) => {
                const next = new Set(folded);

                if (!next.delete(key)) next.add(key);
                saveFolded([...next].join("\n"));
              },
            }
          : undefined
      }
      home={composer ? { search: palette.show, bar } : undefined}
    />
  );
  const page = (
    <>
      <Stack.Screen
        options={{
          title: composer ? "" : "Archived Chats",
          contentStyle: { backgroundColor: theme.groupedPage },
        }}
      />
      {composer ? (
        <InboxToolbar
          actions={actions}
          home={{
            connection: inbox.copy.label,
            collapseAll: () =>
              saveFolded([...inbox.named.map((folder) => folder.id), NO_FOLDER_KEY].join("\n")),
          }}
        />
      ) : null}
      {composer ? <DrawerSwipeArea active={shown && !palette.open}>{list}</DrawerSwipeArea> : list}
      <CommandPalette palette={palette} inbox={inbox} actions={actions} show={show} />
    </>
  );

  if (!composer) return page;

  return (
    <BottomChrome value={homeBarReserve(insets.bottom)}>
      <ComposerFoldProvider>
        <ComposerTab>{page}</ComposerTab>
        <HomeBar
          scroll={bar}
          width={width}
          folders={inbox.named}
          folder={project}
          active={show === "active"}
          plain={
            inbox.content.kind === "unreachable" && tailnetSignInLabel(inbox.status) !== undefined
          }
          onFolder={setProject}
          onActive={(active) => actions.show(active ? "active" : "all")}
          onSettings={actions.openSettings}
          onSearch={palette.show}
        />
      </ComposerFoldProvider>
    </BottomChrome>
  );
}
