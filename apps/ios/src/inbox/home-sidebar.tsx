import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { css, html } from "react-strict-dom";
import type { ChatsRow } from "@nyte-ai/sdk/server";
import { formatTimeAgo, groupByWorkspace } from "@nyte-ai/sdk/view";
import type { TaskState } from "@nyte-ai/sdk/view";
import { useHostPresentation } from "../computers/host-context.tsx";
import { Card } from "../ui/card.tsx";
import { useDrawer, useDrawerAwake } from "../ui/drawer.tsx";
import { GlassButton } from "../ui/glass-button.tsx";
import { Glyph } from "../ui/glyph.tsx";
import { Inset, LayoutModalBoundary } from "../ui/layout.tsx";
import { runStateTones } from "../ui/run-state.ts";
import {
  opacities,
  sidebarMetrics,
  sizes,
  space,
  textStyles,
  textTones,
  tokens,
} from "../ui/theme.ts";
import { folderName, useInboxClock } from "./inbox-data.ts";
import { INBOX_TAB } from "./inbox-navigation.ts";
import { useServerFeeds } from "./server-feeds.tsx";
import type { ServerFeeds } from "./server-feeds.tsx";
import { activityAt, sessionSummary } from "./sessions.ts";
import { useMountEffect } from "../ui/use-mount-effect.ts";
import { Text } from "@nyte-ai/ui/text";

const PAGE = 5;

const HOME = "home";

const SECTION_HEADER = 40;

export function HomeSidebar() {
  const awake = useDrawerAwake();
  const feeds = useServerFeeds();
  const [held, setHeld] = useState(feeds);
  const [mounted, setMounted] = useState(false);

  if (awake && held !== feeds) setHeld(feeds);

  useMountEffect(() => {
    const idle = requestIdleCallback(() => setMounted(true));

    return () => cancelIdleCallback(idle);
  });

  return mounted || awake ? <SidebarPanel feeds={held} awake={awake} /> : null;
}

function SidebarPanel({ feeds, awake }: { feeds: ServerFeeds; awake: boolean }) {
  const insets = useSafeAreaInsets();
  const drawer = useDrawer();
  const { roots, marks, projects } = feeds;
  const now = useInboxClock(awake);
  const staleSince = useHostPresentation((host) => host.since);
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  const [shown, setShown] = useState<ReadonlyMap<string, number>>(new Map());

  const folders = projects.kind === "ready" ? projects.all : [];
  const pinned = roots.filter((row) => row.pinned === true);
  const workspaces = groupByWorkspace(
    roots.filter((row) => row.pinned !== true),
    folders,
  ).map((group) => ({
    key: group.workspace ?? HOME,
    name: folderName(folders, group.workspace),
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
          contentContainerStyle={{
            paddingBottom: insets.bottom + sizes.screenButton + space.section,
          }}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
        >
          <Inset>
            <html.div style={styles.navigation}>
              <GlassButton
                label="Close sidebar"
                iconOnly
                systemImage="xmark"
                size="target"
                onPress={() => drawer?.hide()}
              />
            </html.div>
            <html.div style={styles.lists}>
              {pinned.length === 0 ? null : (
                <html.section>
                  <SectionHeader name="Pinned" pinned />
                  <Card inset="none">
                    {pinned.map((row, index) => (
                      <SidebarRow
                        key={row.id}
                        row={row}
                        mark={marks(row)}
                        now={now}
                        staleSince={staleSince}
                        last={index === pinned.length - 1}
                      />
                    ))}
                  </Card>
                </html.section>
              )}
              {workspaces.map((group) => {
                const open = !folded.has(group.key);
                const limit = shown.get(group.key) ?? PAGE;
                const hidden = group.rows.length - limit;
                const rows = group.rows.slice(0, limit);

                return (
                  <html.section key={group.key}>
                    <SectionHeader
                      name={group.name}
                      fold={{ open, toggle: () => fold(group.key) }}
                    />
                    {open ? (
                      <Card inset="none">
                        {rows.map((row, index) => (
                          <SidebarRow
                            key={row.id}
                            row={row}
                            mark={marks(row)}
                            now={now}
                            staleSince={staleSince}
                            last={hidden <= 0 && index === rows.length - 1}
                          />
                        ))}
                        {hidden > 0 ? (
                          <ShowMore
                            count={hidden}
                            onPress={() => setShown(new Map(shown).set(group.key, limit + PAGE))}
                          />
                        ) : null}
                      </Card>
                    ) : null}
                  </html.section>
                );
              })}
            </html.div>
          </Inset>
        </ScrollView>
        <View
          pointerEvents="box-none"
          style={[frame.actions, { bottom: Math.max(insets.bottom, space.turn) }]}
        >
          <GlassButton
            label="New"
            systemImage="square.and.pencil"
            size="target"
            prominent
            onPress={() => drawer?.navigate(() => router.push(INBOX_TAB.newHref))}
          />
        </View>
      </html.div>
    </LayoutModalBoundary>
  );
}

function SectionHeader({
  name,
  fold,
  pinned,
}: {
  name: string;
  pinned?: boolean;
  fold?: { readonly open: boolean; readonly toggle: () => void };
}) {
  const header = (pressed: boolean) => (
    <html.div style={[styles.header, pressed && styles.pressedButton]}>
      {pinned ? <Glyph name="pin.fill" size="chip" /> : null}
      <html.h2 style={[textStyles.content, textTones.secondaryLabel, styles.headerName]}>
        {name}
      </html.h2>
      {fold === undefined ? null : (
        <Glyph
          name={fold.open ? "chevron.down" : "chevron.right"}
          size="chevron"
          tone="secondaryLabel"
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
  last,
}: {
  row: ChatsRow;
  mark: TaskState;
  now: number;
  staleSince: number | undefined;
  last: boolean;
}) {
  const drawer = useDrawer();
  const { title, state, label } = sessionSummary(row, mark, staleSince !== undefined);
  const time = formatTimeAgo(activityAt(row), now);
  const status = state === "finished" ? undefined : label;
  const loud = state === "needsYou" || state === "failed" || state === "retrying";

  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={[title, status, row.unread === true ? "Unread" : undefined, time]
        .filter((part) => part !== undefined)
        .join(", ")}
      onPress={() => drawer?.navigate(() => router.push(`/chat/${row.id}`))}
    >
      {({ pressed }) => (
        <html.div style={[styles.row, pressed && styles.pressedRow]}>
          <html.div style={[styles.body, !last && styles.hairline]}>
            <html.div style={styles.copy}>
              <html.span
                style={[textStyles.listTitle, row.unread === true && styles.unread, styles.title]}
              >
                {title}
              </html.span>
              {status === undefined ? null : (
                <Text
                  size="base"
                  tone="secondary"
                  style={[loud && textTones[runStateTones[state]], styles.status]}
                >
                  {status}
                </Text>
              )}
            </html.div>
            <Text size="sm" tone="tertiary" tabular style={styles.time}>
              {time}
            </Text>
          </html.div>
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
        <html.div style={[styles.row, pressed && styles.pressedRow]}>
          <html.div style={styles.body}>
            <html.span style={[textStyles.listTitle, textTones.link, styles.title]}>
              {label}
            </html.span>
          </html.div>
        </html.div>
      )}
    </Pressable>
  );
}

const frame = StyleSheet.create({
  fill: { flex: 1 },
  actions: { position: "absolute", end: space.turn },
});

const styles = css.create({
  panel: {
    display: "flex",
    flexDirection: "column",
    boxSizing: "border-box",
    height: "100%",
    minHeight: 0,
    position: "relative",
    backgroundColor: tokens.groupedPage,
  },
  top: (inset: number) => ({ paddingTop: inset }),
  navigation: {
    display: "flex",
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "flex-end",
    paddingBottom: space.control,
  },
  lists: {
    display: "flex",
    flexDirection: "column",
    gap: space.tight,
  },
  header: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: space.glyphLabel,
    minHeight: SECTION_HEADER,
    paddingInlineStart: space.control,
    paddingInlineEnd: space.slot,
  },
  headerName: {
    margin: 0,
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 0,
    fontWeight: 600,
    lineClamp: 1,
    textAlign: "start",
  },
  row: {
    display: "flex",
    flexDirection: "row",
    alignItems: "stretch",
    paddingInlineStart: space.gutter,
  },
  body: {
    boxSizing: "border-box",
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 0,
    gap: space.control,
    minHeight: sidebarMetrics.row,
    paddingBlock: space.control,
    paddingInlineEnd: space.gutter,
  },
  hairline: {
    borderBottomWidth: sizes.hairline,
    borderBottomStyle: "solid",
    borderBottomColor: tokens.divider,
  },
  copy: {
    display: "flex",
    flexDirection: "column",
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 0,
    gap: sidebarMetrics.detailGap / 2,
  },
  title: { minWidth: 0, lineClamp: 1, textAlign: "start" },
  unread: { fontWeight: 600 },
  status: { minWidth: 0, lineClamp: 1, textAlign: "start" },
  time: { flexShrink: 0, lineClamp: 1, textAlign: "end" },
  pressedRow: { backgroundColor: tokens.translucentCard },
  pressedButton: { opacity: opacities.pressed },
});
