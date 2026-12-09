import { useState } from "react";
import type { ReactNode } from "react";
import { Pressable, ScrollView, StyleSheet, useWindowDimensions } from "react-native";
import { router, usePathname } from "expo-router";
import type { SFSymbol } from "expo-symbols";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { css, html } from "react-strict-dom";
import type { SessionInfo } from "@nyte-ai/sdk";
import { useHost } from "../computers/host-context.tsx";
import { warmChat } from "../computers/live.ts";
import { Drawer, useDrawer } from "../ui/drawer.tsx";
import { GlassButton } from "../ui/glass-button.tsx";
import { Glyph } from "../ui/glyph.tsx";
import { Inset, WholeWindow } from "../ui/layout.tsx";
import { runStateTones } from "../ui/run-state.ts";
import { StatusGlyph } from "../ui/status-glyph.tsx";
import {
  opacities,
  radii,
  sidebarMetrics,
  sizes,
  space,
  textStyles,
  textTones,
  tokens,
} from "../ui/theme.ts";
import type { InboxFilter } from "./inbox-data.ts";
import { useInbox } from "./inbox-data.ts";
import { INBOX_TABS } from "./inbox-navigation.ts";
import { useInboxTabNavigation } from "./inbox-tab-navigation.ts";
import { workspaceLayout } from "../workspace/workspace-layout.ts";
import { groupWithPinned } from "./inbox-sections.ts";
import { formatActivity, rowStatus, sessionState } from "./sessions.ts";

const PAGE = 5;

const UNTITLED = "New chat";

const NO_PROJECT = "No project";

const EVERY_CHAT = { search: "", project: undefined, show: "all" } as const satisfies InboxFilter;

/**
 * The authenticated stack's shared sidebar, including pages presented above the Inbox.
 */
export function HomeDrawer({ children }: { children: ReactNode }) {
  const path = usePathname();
  const primary = INBOX_TABS.some((tab) => tab.path === path) || path === "/search";

  return (
    <Drawer edgeEnabled={primary} panel={<HomeSidebar />}>
      {children}
    </Drawer>
  );
}

function HomeSidebar() {
  const insets = useSafeAreaInsets();
  const inbox = useInbox(EVERY_CHAT);
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  const [shown, setShown] = useState<ReadonlyMap<string, number>>(new Map());
  const names = new Map(inbox.projects.map((project) => [project.workspace, project.name]));

  const { pinned, workspaces } = groupWithPinned(inbox.sessions, {
    resolveWorkspace: (session) => inbox.projectWorkspace(session.workspace),
  });

  const fold = (workspace: string) => {
    const next = new Set(folded);

    if (!next.delete(workspace)) next.add(workspace);
    setFolded(next);
  };

  return (
    <WholeWindow>
      <html.div style={[styles.panel, styles.top(insets.top)]}>
        <Inset>
          <SidebarNavigation />
        </Inset>
        <ScrollView
          style={frame.fill}
          contentContainerStyle={{ paddingBottom: insets.bottom + sizes.target + space.turn }}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
        >
          <Inset>
            <html.div style={styles.lists}>
              {pinned.length === 0 ? null : (
                <html.section>
                  <SectionHeader symbol="pin.fill" name="Pinned" pinned />
                  {pinned.map((session) => (
                    <SidebarRow
                      key={session.id}
                      session={session}
                      now={inbox.now}
                      staleSince={inbox.staleSince}
                    />
                  ))}
                </html.section>
              )}
              {workspaces.map((group) => {
                const name = names.get(group.workspace) ?? NO_PROJECT;
                const open = !folded.has(group.workspace);
                const limit = shown.get(group.workspace) ?? PAGE;
                const hidden = group.items.length - limit;

                return (
                  <html.section key={group.workspace}>
                    <SectionHeader
                      symbol="folder"
                      name={name}
                      fold={{ open, toggle: () => fold(group.workspace) }}
                    />
                    {open
                      ? group.items
                          .slice(0, limit)
                          .map((session) => (
                            <SidebarRow
                              key={session.id}
                              session={session}
                              now={inbox.now}
                              staleSince={inbox.staleSince}
                            />
                          ))
                      : null}
                    {open && hidden > 0 ? (
                      <ShowMore
                        count={hidden}
                        onPress={() => setShown(new Map(shown).set(group.workspace, limit + PAGE))}
                      />
                    ) : null}
                  </html.section>
                );
              })}
            </html.div>
          </Inset>
        </ScrollView>
        <html.div style={[styles.footer, styles.bottom(insets.bottom + space.tight)]}>
          <Inset>
            <SidebarActions />
          </Inset>
        </html.div>
      </html.div>
    </WholeWindow>
  );
}

function SidebarNavigation() {
  const drawer = useDrawer();
  const navigation = useInboxTabNavigation();

  return (
    <html.div style={styles.navigation}>
      {INBOX_TABS.map((tab, index) => {
        const selected = navigation.current === index;

        return (
          <Pressable
            key={tab.name}
            accessibilityRole="button"
            accessibilityLabel={tab.section.label}
            accessibilityState={{ selected }}
            onPress={() => {
              const run = () => navigation.select(index);
              if (drawer === undefined) run();
              else drawer.navigate(run);
            }}
          >
            {({ pressed }) => (
              <NavigationRow
                symbol={selected ? tab.section.chosenIcon : tab.section.icon}
                label={tab.section.label}
                pressed={pressed}
              />
            )}
          </Pressable>
        );
      })}
    </html.div>
  );
}

function NavigationRow({
  symbol,
  label,
  pressed = false,
}: {
  symbol: SFSymbol;
  label: string;
  pressed?: boolean;
}) {
  return (
    <html.div style={[styles.navRow, pressed && styles.pressedRow]} aria-hidden>
      <html.div style={styles.navGlyph}>
        <Glyph name={symbol} size="navigation" tone="label" />
      </html.div>
      <html.span style={[textStyles.sidebarNav, styles.navLabel]}>{label}</html.span>
    </html.div>
  );
}

function SidebarActions() {
  const drawer = useDrawer();
  const navigation = useInboxTabNavigation();
  const wide = workspaceLayout(useWindowDimensions().width).kind === "regular";

  return (
    <html.div style={styles.actions}>
      <GlassButton
        label="New"
        systemImage="square.and.pencil"
        size="target"
        prominent
        onPress={() => {
          const href = wide ? "/new" : (INBOX_TABS[navigation.current]?.newHref ?? "/(home)/new");
          const run = () => router.push(href);
          if (drawer === undefined) run();
          else drawer.navigate(run);
        }}
      />
    </html.div>
  );
}

function SectionHeader({
  symbol,
  name,
  fold,
  pinned = false,
}: {
  symbol: SFSymbol;
  name: string;
  pinned?: boolean;
  fold?: { readonly open: boolean; readonly toggle: () => void };
}) {
  const header = (pressed: boolean) => (
    <html.div
      style={[styles.header, pinned && styles.pinnedHeader, pressed && styles.pressedButton]}
    >
      <html.div style={styles.sectionGlyph}>
        <Glyph name={symbol} size="sidebarSection" />
      </html.div>
      <html.h2
        style={[pinned ? textStyles.sidebarPinned : textStyles.sidebarSection, styles.headerName]}
      >
        {name}
      </html.h2>
      {fold === undefined ? null : (
        <Glyph
          name={fold.open ? "chevron.down" : "chevron.right"}
          size="chevron"
          tone="tertiaryLabel"
        />
      )}
    </html.div>
  );

  if (fold === undefined) return header(false);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={name}
      accessibilityState={{ expanded: fold.open }}
      onPress={fold.toggle}
    >
      {({ pressed }) => header(pressed)}
    </Pressable>
  );
}

function SidebarRow({
  session,
  now,
  staleSince,
}: {
  session: SessionInfo;
  now: number;
  staleSince: number | undefined;
}) {
  const { client } = useHost();
  const drawer = useDrawer();
  const title = session.name === null || session.name === "" ? UNTITLED : session.name;
  const time = formatActivity(session.lastActivityAt, now);
  const state = sessionState(session);
  const running = state === "working" || state === "retrying";
  const shownState = running && staleSince !== undefined ? "stale" : state;
  const status =
    shownState === "finished" || shownState === "neutral"
      ? undefined
      : shownState === "stale"
        ? `Last seen ${rowStatus(session).toLowerCase()}`
        : rowStatus(session);

  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={[title, status, time].filter((part) => part !== undefined).join(", ")}
      onPressIn={() => warmChat(client, session.id)}
      onPress={() => {
        const run = () => router.push(`/chat/${session.id}`);
        if (drawer === undefined) run();
        else drawer.navigate(run);
      }}
    >
      {({ pressed }) => (
        <html.div
          style={[
            styles.row,
            status !== undefined && styles.activityRow,
            pressed && styles.pressedRow,
          ]}
        >
          <html.div style={styles.copy}>
            <html.span style={[textStyles.sidebarRow, styles.title]}>{title}</html.span>
            {status === undefined ? null : (
              <html.div style={styles.activity}>
                {shownState === "needsYou" ? null : <StatusGlyph status={shownState} size="chip" />}
                <html.span
                  style={[
                    textStyles.sidebarStatus,
                    textTones[runStateTones[shownState]],
                    styles.status,
                  ]}
                >
                  {status}
                </html.span>
              </html.div>
            )}
          </html.div>
          <html.span
            style={[
              textStyles.sidebarStamp,
              styles.time,
              status !== undefined && styles.activityTime,
            ]}
          >
            {time}
          </html.span>
        </html.div>
      )}
    </Pressable>
  );
}

function ShowMore({ count, onPress }: { count: number; onPress: () => void }) {
  const label = `Show ${String(count)} more`;

  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress}>
      {({ pressed }) => (
        <html.div style={[styles.row, styles.more, pressed && styles.pressedRow]}>
          <html.span style={textStyles.sidebarMore}>{label}</html.span>
        </html.div>
      )}
    </Pressable>
  );
}

const frame = StyleSheet.create({
  fill: { flex: 1 },
});

const styles = css.create({
  panel: {
    display: "flex",
    flexDirection: "column",
    flexGrow: 1,
    minHeight: 0,
    position: "relative",
  },
  top: (inset: number) => ({ paddingTop: inset }),
  bottom: (inset: number) => ({ paddingBottom: inset }),
  navigation: {
    display: "flex",
    flexDirection: "column",
    paddingTop: sidebarMetrics.navTop,
    paddingBottom: sidebarMetrics.navBelow,
    paddingInline: space.slot,
  },
  navRow: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    minHeight: sidebarMetrics.navRow,
    gap: sidebarMetrics.navGap,
    borderRadius: radii.code,
  },
  navGlyph: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    width: sizes.glyphSlot,
    flexShrink: 0,
  },
  navLabel: { flexGrow: 1, flexShrink: 1, minWidth: 0, lineClamp: 1, textAlign: "start" },
  lists: {
    display: "flex",
    flexDirection: "column",
    gap: sidebarMetrics.sectionGap,
  },
  header: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: space.control,
    minHeight: sidebarMetrics.header,
    paddingInlineStart: sidebarMetrics.headerStart,
    paddingInlineEnd: space.tight,
  },
  pinnedHeader: { minHeight: sidebarMetrics.pinnedHeader },
  sectionGlyph: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    width: sidebarMetrics.sectionGlyph,
    flexShrink: 0,
  },
  headerName: {
    margin: 0,
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 0,
    lineClamp: 1,
    textAlign: "start",
  },
  row: {
    boxSizing: "border-box",
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: space.control,
    minHeight: sidebarMetrics.row,
    paddingBlock: space.glyphLabel,
    paddingInlineStart: sidebarMetrics.rowStart,
    paddingInlineEnd: sidebarMetrics.rowEnd,
    borderRadius: radii.code,
  },
  activityRow: { minHeight: sidebarMetrics.activityRow },
  more: { minHeight: sidebarMetrics.header },
  copy: {
    display: "flex",
    flexDirection: "column",
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 0,
    gap: sidebarMetrics.detailGap,
  },
  title: { minWidth: 0, lineClamp: 1, textAlign: "start" },
  activity: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: space.tight,
  },
  status: { flexShrink: 1, minWidth: 0, lineClamp: 1, textAlign: "start" },
  time: {
    flexShrink: 0,
    minWidth: sidebarMetrics.timestampWidth,
    lineClamp: 1,
    textAlign: "end",
  },
  activityTime: { alignSelf: "flex-start", paddingTop: sidebarMetrics.activityStampTop },
  footer: {
    position: "absolute",
    bottom: 0,
    insetInline: 0,
  },
  actions: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.gutter,
  },
  pressedRow: { backgroundColor: tokens.translucentCard },
  pressedButton: { opacity: opacities.pressed },
});
