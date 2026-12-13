import { useIsFocused } from "expo-router";
import { useState } from "react";
import { StyleSheet, View } from "react-native";
import Animated from "react-native-reanimated";
import { useCommandPull } from "./command-pull-view.tsx";
import { css, html } from "react-strict-dom";
import { ComposerTab, NewAgentState } from "../composer/new-agent-screen.tsx";
import type { Projects } from "../composer/projects.ts";
import { NyteMark } from "../computers/nyte-mark.tsx";
import { DrawerSwipeArea } from "../ui/drawer.tsx";
import { Inset, ReadingColumn, useScrollLayout } from "../ui/layout.tsx";
import { space, textStyles } from "../ui/theme.ts";
import { CommandPalette, useCommandPalette } from "./command-palette.tsx";
import { InboxToolbar } from "./inbox-toolbar.tsx";
import { useInboxActions } from "./inbox-actions.ts";
import { useInbox } from "./inbox-data.ts";

const MARK = 56;

const GREETING = { markGap: 18, below: 28 } as const;

/** Chat activity stays on the tray. Only development builds expose the preview command. */
export function HomeScreen() {
  const shown = useIsFocused();
  const palette = useCommandPalette(shown);
  const inbox = useInbox({ search: "", project: undefined, show: "all" });

  const actions = useInboxActions({
    folders: inbox.folders,
    openPalette: palette.show,
  });

  return (
    <ComposerTab>
      <InboxToolbar primary inbox={inbox} actions={actions} />
      <DrawerSwipeArea active={shown && !palette.open}>
        <HomeCanvas openPalette={actions.openPalette} projects={inbox.folders} />
      </DrawerSwipeArea>
      <CommandPalette palette={palette} inbox={inbox} actions={actions} />
    </ComposerTab>
  );
}

function HomeCanvas({ projects, openPalette }: { projects: Projects; openPalette: () => void }) {
  const idle = projects.kind === "ready" && projects.available.length > 0;
  const pull = useCommandPull(openPalette);
  const scroll = useScrollLayout({ extraTop: space.gutter });

  return (
    <ReadingColumn>
      {idle ? (
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, scroll.contentContainerStyle]}>
          <Greeting />
        </View>
      ) : null}
      <Animated.ScrollView
        alwaysBounceVertical
        onScroll={pull}
        scrollEventThrottle={16}
        style={frame.fill}
        contentContainerStyle={scroll.contentContainerStyle}
        contentInsetAdjustmentBehavior={scroll.contentInsetAdjustmentBehavior}
        automaticallyAdjustsScrollIndicatorInsets={scroll.automaticallyAdjustsScrollIndicatorInsets}
        scrollIndicatorInsets={scroll.scrollIndicatorInsets}
        keyboardDismissMode="interactive"
        keyboardShouldPersistTaps="handled"
      >
        {idle ? null : <NewAgentState projects={projects} idle={null} />}
      </Animated.ScrollView>
    </ReadingColumn>
  );
}

function Greeting() {
  const [hour] = useState(() => new Date().getHours());
  const part = hour < 5 || hour >= 18 ? "evening" : hour < 12 ? "morning" : "afternoon";

  return (
    <html.div style={styles.greeting}>
      <Inset align="center">
        <html.div style={styles.block}>
          <NyteMark size={MARK} />
          <html.h1 style={[textStyles.greeting, styles.centred]}>{`Good ${part}`}</html.h1>
        </html.div>
      </Inset>
    </html.div>
  );
}

const frame = StyleSheet.create({
  fill: { flex: 1 },
});

const styles = css.create({
  greeting: {
    display: "flex",
    flexDirection: "column",
    boxSizing: "border-box",
    height: "100%",
    justifyContent: "center",
    paddingBottom: GREETING.below,
  },
  block: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    gap: GREETING.markGap,
  },
  centred: { margin: 0, textAlign: "center" },
});
