import { use, useState } from "react";
import type { ReactNode } from "react";
import { ScrollView, StyleSheet } from "react-native";
import { Stack } from "expo-router/stack";
import { useHeaderHeight } from "expo-router/react-navigation";
import { css, html } from "react-strict-dom";
import type { SessionInfo } from "@nyte-ai/sdk";
import { ComposerTab, NewAgentState } from "../composer/new-agent-screen.tsx";
import { NyteMark } from "../computers/nyte-mark.tsx";
import { useHost } from "../computers/host-context.tsx";
import { CardSection } from "../ui/card.tsx";
import { useDrawer } from "../ui/drawer.tsx";
import { useKeyCommand } from "../ui/key-commands.ts";
import { DockHeight, Inset } from "../ui/layout.tsx";
import { radii, space, textStyles, textTones, tokens } from "../ui/theme.ts";
import { useShown } from "../workspace/pane.ts";
import { CommandPalette } from "./command-palette.tsx";
import { HostMenu } from "./host-menu.tsx";
import { useInboxActions } from "./inbox-actions.ts";
import { useInbox } from "./inbox-data.ts";
import type { Inbox, WorkspaceId } from "./inbox-data.ts";
import { paletteCommands } from "./palette-commands.ts";
import { useSessionActions } from "./session-actions.ts";
import { SessionRow, SessionRowContext } from "./session-row.tsx";
import { sessionState, unsettled } from "./sessions.ts";

const MARK = 56;

const NOW_ROWS = 3;

const GREETING = { markGap: 18, below: 28 } as const;

const COUNT = { dot: 6, ruleHeight: 10, ruleWidth: 1 } as const;

/**
 * The Home tab: the mark and a greeting with the live counts, and under them, just over New Agent's
 * composer, the chats running now, the ones that want the person first. A new chat starts here,
 * where the app opens. The bar's first button opens the sidebar from the `HomeDrawer` around the
 * tabs.
 */
export function HomeScreen() {
  const { host, hosts } = useHost();
  const shown = useShown();
  const [project, setProject] = useState<WorkspaceId>();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const inbox = useInbox({ search: "", project, show: "active" });
  const sessionActions = useSessionActions(inbox.status);
  const sidebar = useDrawer();
  const live = liveSessions(inbox);

  const actions = useInboxActions({
    folders: inbox.folders,
    openPalette: () => setPaletteOpen(true),
    chooseProject: setProject,
  });

  useKeyCommand("palette", shown ? actions.openPalette : undefined);

  return (
    <ComposerTab>
      <Stack.Toolbar placement="left">
        {sidebar === undefined || sidebar.open ? null : (
          <Stack.Toolbar.Button
            icon="sidebar.left"
            accessibilityLabel="Sidebar"
            onPress={sidebar.show}
          />
        )}
        <Stack.Toolbar.View>
          <HostMenu status={inbox.status} copy={inbox.copy} actions={actions} />
        </Stack.Toolbar.View>
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button
          icon="magnifyingglass"
          accessibilityLabel="Search"
          onPress={actions.openPalette}
        />
      </Stack.Toolbar>
      <HomeScroll>
        <NewAgentState
          projects={inbox.folders}
          idle={
            <SessionRowContext
              value={{ now: inbox.now, staleSince: inbox.staleSince, actions: sessionActions }}
            >
              <Greeting live={live} />
              {live.length === 0 ? null : (
                <html.div style={styles.now}>
                  <CardSection
                    title="Active now"
                    action={{ label: "All chats", run: () => actions.show("all") }}
                  >
                    {live.slice(0, NOW_ROWS).map((session, index, shownRows) => (
                      <SessionRow
                        key={session.id}
                        session={session}
                        project={findProjectName(inbox, session)}
                        last={index === shownRows.length - 1}
                      />
                    ))}
                  </CardSection>
                </html.div>
              )}
            </SessionRowContext>
          }
        />
      </HomeScroll>
      <CommandPalette
        open={paletteOpen}
        sessions={inbox.sessions}
        commands={paletteCommands({ inbox, actions, host, hosts, show: "active" })}
        onClose={() => setPaletteOpen(false)}
      />
    </ComposerTab>
  );
}

function HomeScroll({ children }: { children: ReactNode }) {
  const headerHeight = useHeaderHeight();
  const dock = use(DockHeight);

  return (
    <ScrollView
      style={frame.fill}
      contentContainerStyle={[frame.content, { paddingTop: headerHeight, paddingBottom: dock }]}
      contentInsetAdjustmentBehavior="never"
      keyboardDismissMode="on-drag"
      keyboardShouldPersistTaps="handled"
    >
      {children}
    </ScrollView>
  );
}

function liveSessions(inbox: Inbox): readonly SessionInfo[] {
  const live = inbox.sessions.filter(unsettled);

  return [...live.filter(wantsPerson), ...live.filter((session) => !wantsPerson(session))];
}

function wantsPerson(session: SessionInfo): boolean {
  const state = sessionState(session);

  return state === "needsYou" || state === "failed";
}

function findProjectName(inbox: Inbox, session: SessionInfo): string | undefined {
  return inbox.projects.find((project) => project.workspace === session.workspace)?.name;
}

function Greeting({ live }: { live: readonly SessionInfo[] }) {
  const [hour] = useState(() => new Date().getHours());
  const part = hour < 5 || hour >= 18 ? "evening" : hour < 12 ? "morning" : "afternoon";
  const states = live.map(sessionState);
  const working = states.filter((state) => state === "working" || state === "retrying").length;
  const waiting = states.filter((state) => state === "needsYou").length;

  return (
    <html.div style={styles.greeting}>
      <Inset align="center">
        <html.div style={styles.block}>
          <NyteMark size={MARK} />
          <html.div style={styles.words}>
            <html.h1 style={[textStyles.greeting, styles.centred]}>{`Good ${part}`}</html.h1>
            {working === 0 && waiting === 0 ? null : (
              <html.div style={styles.counts}>
                {working === 0 ? null : <Count text={`${String(working)} working`} />}
                {working === 0 || waiting === 0 ? null : <html.div style={styles.rule} />}
                {waiting === 0 ? null : (
                  <Count
                    text={`${String(waiting)} ${waiting === 1 ? "needs" : "need"} you`}
                    needsYou
                  />
                )}
              </html.div>
            )}
          </html.div>
        </html.div>
      </Inset>
    </html.div>
  );
}

function Count({ text, needsYou = false }: { text: string; needsYou?: boolean }) {
  return (
    <html.div style={styles.count}>
      <html.div style={[styles.dot, needsYou ? styles.waitingDot : styles.workingDot]} />
      <html.span style={[textStyles.greetingDetail, needsYou && textTones.needsYou]}>
        {text}
      </html.span>
    </html.div>
  );
}

const frame = StyleSheet.create({
  fill: { flex: 1 },
  content: { flexGrow: 1 },
});

const styles = css.create({
  greeting: {
    display: "flex",
    flexDirection: "column",
    flexGrow: 1,
    justifyContent: "center",
    paddingBottom: GREETING.below,
  },
  block: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    gap: GREETING.markGap,
  },
  words: { display: "flex", flexDirection: "column", alignItems: "center", gap: space.control },
  centred: { margin: 0, textAlign: "center" },
  counts: {
    display: "flex",
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "center",
    gap: space.slot,
  },
  count: { display: "flex", flexDirection: "row", alignItems: "center", gap: space.glyphLabel },
  dot: { width: COUNT.dot, height: COUNT.dot, borderRadius: radii.capsule },
  workingDot: { backgroundColor: tokens.link },
  waitingDot: { backgroundColor: tokens.needsYou },
  rule: { width: COUNT.ruleWidth, height: COUNT.ruleHeight, backgroundColor: tokens.quietRule },
  now: { paddingBottom: space.control },
});
