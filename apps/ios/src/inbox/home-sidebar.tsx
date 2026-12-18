import { useState } from "react";
import { Pressable, ScrollView, StyleSheet } from "react-native";
import { router } from "expo-router";
import type { SFSymbol } from "expo-symbols";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { css, html } from "react-strict-dom";
import type { ChatsRow } from "@nyte-ai/sdk/server";
import { formatTimeAgo, groupByWorkspace } from "@nyte-ai/sdk/view";
import type { TaskState } from "@nyte-ai/sdk/view";
import { useDrawer } from "../ui/drawer.tsx";
import { GlassButton } from "../ui/glass-button.tsx";
import { Glyph } from "../ui/glyph.tsx";
import { Inset, LayoutModalBoundary } from "../ui/layout.tsx";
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
import { activityAt, sessionSummary } from "./sessions.ts";
import { Text } from "@nyte-ai/ui/text";

const PAGE = 5;

const HOME = "home";

const EVERY_CHAT = { search: "", project: undefined, show: "all" } as const satisfies InboxFilter;

export function HomeSidebar() {
  const insets = useSafeAreaInsets();
  const inbox = useInbox(EVERY_CHAT);
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  const [shown, setShown] = useState<ReadonlyMap<string, number>>(new Map());

  const recent = inbox.chats.toSorted((left, right) => activityAt(right) - activityAt(left));
  const pinned = recent.filter((row) => row.pinned === true);
  const workspaces = groupByWorkspace(
    recent.filter((row) => row.pinned !== true),
    inbox.folders.kind === "ready" ? inbox.folders.all : [],
  ).map((group) => ({
    key: group.workspace ?? HOME,
    workspace: group.workspace,
    rows: group.sessions,
  }));

  const fold = (workspace: string) => {
    const next = new Set(folded);

    if (!next.delete(workspace)) next.add(workspace);
    setFolded(next);
  };

  return (
    <LayoutModalBoundary>
      <html.div style={[styles.panel, styles.top(insets.top)]}>
        <ScrollView
          style={frame.fill}
          contentInsetAdjustmentBehavior="never"
          contentContainerStyle={{ paddingBottom: space.gutter }}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
        >
          <Inset>
            <SidebarNavigation />
            <html.div style={styles.lists}>
              {pinned.length === 0 ? null : (
                <html.section>
                  <SectionHeader symbol="pin.fill" name="Pinned" pinned />
                  {pinned.map((row) => (
                    <SidebarRow
                      key={row.id}
                      row={row}
                      mark={inbox.marks(row)}
                      now={inbox.now}
                      staleSince={inbox.staleSince}
                    />
                  ))}
                </html.section>
              )}
              {workspaces.map((group) => {
                const name = inbox.nameProject(group.workspace);
                const open = !folded.has(group.key);
                const limit = shown.get(group.key) ?? PAGE;
                const hidden = group.rows.length - limit;

                return (
                  <html.section key={group.key}>
                    <SectionHeader
                      symbol="folder"
                      name={name}
                      fold={{ open, toggle: () => fold(group.key) }}
                    />
                    {open
                      ? group.rows
                          .slice(0, limit)
                          .map((row) => (
                            <SidebarRow
                              key={row.id}
                              row={row}
                              mark={inbox.marks(row)}
                              now={inbox.now}
                              staleSince={inbox.staleSince}
                            />
                          ))
                      : null}
                    {open && hidden > 0 ? (
                      <ShowMore
                        count={hidden}
                        onPress={() => setShown(new Map(shown).set(group.key, limit + PAGE))}
                      />
                    ) : null}
                  </html.section>
                );
              })}
            </html.div>
          </Inset>
        </ScrollView>
        <html.div style={[styles.footer, styles.bottom(insets.bottom)]}>
          <Inset>
            <SidebarActions />
          </Inset>
        </html.div>
      </html.div>
    </LayoutModalBoundary>
  );
}

function SidebarNavigation() {
  const drawer = useDrawer();
  const navigation = useInboxTabNavigation();

  return (
    <html.div style={styles.navigation}>
      <html.div style={styles.destinations}>
        {INBOX_TABS.map((tab, index) => {
          const selected = navigation.current === index;

          return (
            <Pressable
              key={tab.name}
              accessibilityRole="button"
              accessibilityLabel={tab.section.label}
              accessibilityState={{ selected }}
              onPress={() => drawer?.navigate(() => navigation.select(index))}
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
      <html.div style={styles.close}>
        <GlassButton
          label="Close sidebar"
          iconOnly
          systemImage="xmark"
          size="target"
          onPress={() => drawer?.hide()}
        />
      </html.div>
    </html.div>
  );
}

function NavigationRow({
  symbol,
  label,
  pressed,
}: {
  symbol: SFSymbol;
  label: string;
  pressed: boolean;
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

  return (
    <html.div style={styles.actions}>
      <GlassButton
        label="Settings"
        iconOnly
        systemImage="gearshape"
        size="target"
        onPress={() => drawer?.navigate(() => router.push("/settings"))}
      />
      <GlassButton
        label="New"
        systemImage="square.and.pencil"
        size="target"
        prominent
        onPress={() => drawer?.navigate(() => router.push(navigation.newHref))}
      />
    </html.div>
  );
}

function SectionHeader({
  symbol,
  name,
  fold,
  pinned,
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
  row,
  mark,
  now,
  staleSince,
}: {
  row: ChatsRow;
  mark: TaskState;
  now: number;
  staleSince: number | undefined;
}) {
  const drawer = useDrawer();
  const { title, state, label } = sessionSummary(row, mark, staleSince !== undefined);
  const time = formatTimeAgo(activityAt(row), now);
  const status = state === "finished" ? undefined : label;

  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={[title, status, time].filter((part) => part !== undefined).join(", ")}
      onPress={() => drawer?.navigate(() => router.push(`/chat/${row.id}`))}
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
                {state === "needsYou" ? null : <StatusGlyph status={state} size="chip" />}
                <Text
                  size="base"
                  tone="secondary"
                  style={[textTones[runStateTones[state]], styles.status]}
                >
                  {status}
                </Text>
              </html.div>
            )}
          </html.div>
          <Text
            size="base"
            tone="secondary"
            tabular
            style={[styles.time, status !== undefined && styles.activityTime]}
          >
            {time}
          </Text>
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
    boxSizing: "border-box",
    height: "100%",
    minHeight: 0,
    position: "relative",
  },
  top: (inset: number) => ({ paddingTop: inset }),
  bottom: (inset: number) => ({ paddingBottom: inset }),
  navigation: {
    display: "flex",
    flexDirection: "row",
    alignItems: "flex-start",
    paddingTop: sidebarMetrics.navTop,
    paddingBottom: sidebarMetrics.navBelow,
    gap: space.slot,
  },
  close: {
    display: "flex",
    flexDirection: "column",
    justifyContent: "center",
    minHeight: sidebarMetrics.navRow,
  },
  destinations: {
    display: "flex",
    flexDirection: "column",
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 0,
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
    flexShrink: 0,
    paddingTop: space.control,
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
