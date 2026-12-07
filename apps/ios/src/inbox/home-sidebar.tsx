import { useState } from "react";
import type { ReactNode } from "react";
import { Pressable, ScrollView, StyleSheet } from "react-native";
import { router, usePathname } from "expo-router";
import type { SFSymbol } from "expo-symbols";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { css, html } from "react-strict-dom";
import type { SessionInfo } from "@nyte-ai/sdk";
import { useHost } from "../computers/host-context.tsx";
import { warmChat } from "../computers/live.ts";
import { Button } from "../ui/button.tsx";
import { Drawer, useDrawer } from "../ui/drawer.tsx";
import { GlassButton } from "../ui/glass-button.tsx";
import { Glyph } from "../ui/glyph.tsx";
import { Inset, WholeWindow } from "../ui/layout.tsx";
import { runStateTones } from "../ui/run-state.ts";
import { SearchField } from "../ui/search-field.tsx";
import { StatusGlyph } from "../ui/status-glyph.tsx";
import {
  opacities,
  radii,
  sidebarMetrics,
  space,
  textStyles,
  textTones,
  tokens,
} from "../ui/theme.ts";
import { Unavailable } from "../ui/unavailable.tsx";
import type { InboxFilter } from "./inbox-data.ts";
import { useInbox } from "./inbox-data.ts";
import { groupWithPinned } from "./inbox-sections.ts";
import { formatActivity, rowStatus, sessionState } from "./sessions.ts";

const PAGE = 5;

const UNTITLED = "New chat";

const NO_PROJECT = "No project";

const EVERY_CHAT = { search: "", project: undefined, show: "all" } as const satisfies InboxFilter;

/**
 * The tabs inside Home's sidebar drawer. The edge swipe opens it only while Home's first page is
 * in front, so it never fights a chat's back swipe.
 */
export function HomeDrawer({ children }: { children: ReactNode }) {
  const home = usePathname() === "/";

  return (
    <Drawer panel={<HomeSidebar />} edgeSwipe={home}>
      {children}
    </Drawer>
  );
}

function HomeSidebar() {
  const insets = useSafeAreaInsets();
  const inbox = useInbox(EVERY_CHAT);
  const [query, setQuery] = useState("");
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  const [shown, setShown] = useState<ReadonlyMap<string, number>>(new Map());
  const needle = query.trim().toLowerCase();
  const searching = needle !== "";
  const names = new Map(inbox.projects.map((project) => [project.workspace, project.name]));

  const matching = searching
    ? inbox.sessions.filter((session) => session.name?.toLowerCase().includes(needle) === true)
    : inbox.sessions;

  const { pinned, workspaces } = groupWithPinned(matching);

  const fold = (workspace: string) => {
    const next = new Set(folded);

    if (!next.delete(workspace)) next.add(workspace);
    setFolded(next);
  };

  return (
    <WholeWindow>
      <html.div style={[styles.panel, styles.top(insets.top + sidebarMetrics.toolsTop)]}>
        <Inset>
          <html.div style={styles.tools}>
            <SearchField
              value={query}
              onChangeText={setQuery}
              placeholder="Search"
              autoFocus={false}
            />
            <SettingsButton />
          </html.div>
        </Inset>
        <ScrollView
          style={frame.fill}
          contentContainerStyle={frame.listContent}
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
                const open = searching || !folded.has(group.workspace);
                const limit = searching ? group.items.length : (shown.get(group.workspace) ?? PAGE);
                const hidden = group.items.length - limit;

                return (
                  <html.section key={group.workspace}>
                    <SectionHeader
                      symbol="folder"
                      name={name}
                      fold={searching ? undefined : { open, toggle: () => fold(group.workspace) }}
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
              {searching && matching.length === 0 ? (
                <Unavailable
                  title="No Results"
                  description={`No chat titles match “${query.trim()}”.`}
                  systemImage="magnifyingglass"
                />
              ) : null}
            </html.div>
          </Inset>
        </ScrollView>
        <html.div style={[styles.footer, styles.bottom(insets.bottom + space.tight)]}>
          <Inset>
            <NewChatButton />
          </Inset>
        </html.div>
      </html.div>
    </WholeWindow>
  );
}

function SettingsButton() {
  const drawer = useDrawer();

  return (
    <GlassButton
      label="Settings"
      systemImage="gearshape"
      iconOnly
      size="target"
      onPress={() => {
        drawer?.hide(true);
        router.push("/settings");
      }}
    />
  );
}

function NewChatButton() {
  const drawer = useDrawer();

  return (
    <Button
      label="New chat"
      systemImage="plus"
      size="small"
      fill
      onPress={() => {
        drawer?.hide(true);
        router.push("/new");
      }}
    />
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
    <html.div style={[styles.header, pinned && styles.pinnedHeader, pressed && styles.pressedButton]}>
      <html.div style={styles.sectionGlyph}>
        <Glyph name={symbol} size="sidebarSection" />
      </html.div>
      <html.h2 style={[textStyles.sidebarSection, styles.headerName]}>{name}</html.h2>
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
        drawer?.hide(true);
        router.push(`/chat/${session.id}`);
      }}
    >
      {({ pressed }) => (
        <html.div style={[styles.row, status !== undefined && styles.activityRow, pressed && styles.pressedRow]}>
          <html.div style={styles.copy}>
            <html.span style={[textStyles.sidebarRow, styles.title]}>{title}</html.span>
            {status === undefined ? null : (
              <html.div style={styles.activity}>
                {shownState === "needsYou" ? null : <StatusGlyph status={shownState} size="chip" />}
                <html.span style={[textStyles.sidebarStatus, textTones[runStateTones[shownState]], styles.status]}>
                  {status}
                </html.span>
              </html.div>
            )}
          </html.div>
          <html.span style={[textStyles.sidebarStamp, styles.time, status !== undefined && styles.activityTime]}>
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
  listContent: { paddingBottom: space.control },
});

const styles = css.create({
  panel: {
    display: "flex",
    flexDirection: "column",
    flexGrow: 1,
    minHeight: 0,
    backgroundColor: tokens.elevated,
  },
  top: (inset: number) => ({ paddingTop: inset }),
  bottom: (inset: number) => ({ paddingBottom: inset }),
  tools: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: space.control,
    paddingBottom: sidebarMetrics.toolsBelow,
  },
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
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: space.control,
    minHeight: sidebarMetrics.row,
    paddingBlock: space.control,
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
  footer: { flexShrink: 0, paddingTop: space.slot },
  pressedRow: { backgroundColor: tokens.translucentCard },
  pressedButton: { opacity: opacities.pressed },
});
