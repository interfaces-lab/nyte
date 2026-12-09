import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { AccessibilityInfo, Pressable, View } from "react-native";
import { useIsFocused } from "expo-router";
import { AnimatedLegendList } from "@legendapp/list/reanimated";
import Animated, {
  useAnimatedReaction,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
} from "react-native-reanimated";
import type { SharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import type { SFSymbol } from "expo-symbols";
import { css, html } from "react-strict-dom";
import type { SessionInfo } from "@nyte-ai/sdk";
import { useHost } from "../computers/host-context.tsx";
import type { StatusCopy } from "../computers/host-status.ts";
import { Card } from "../ui/card.tsx";
import { Glyph } from "../ui/glyph.tsx";
import { haptic } from "../ui/haptics.ts";
import { Inset, ReadingColumn, useScrollLayout } from "../ui/layout.tsx";
import { Loader } from "../ui/loader.tsx";
import { Disclosure, rowHeights } from "../ui/row.tsx";
import { StatusLine } from "../ui/status-line.tsx";
import {
  iconSizes,
  radii,
  sizes,
  space,
  textStyles,
  textTones,
  tokens,
  useTheme,
} from "../ui/theme.ts";
import type { InboxActions } from "./inbox-actions.ts";
import type { Inbox, InboxFilter, InboxItem, Project } from "./inbox-data.ts";
import { InboxEmpty } from "./inbox-empty.tsx";
import { commandPullDistance, commandPullFeedback, commandPullLayout } from "./command-pull.ts";
import { groupWithPinned } from "./inbox-sections.ts";
import { SessionRow } from "./session-row.tsx";

const FOLDER_GAP = 5;

const NO_PROJECT = "No project";

const PINNED = "Pinned";

interface ChatSection {
  readonly key: string;
  readonly name: string;
  readonly symbol: SFSymbol;
  readonly sessions: readonly SessionInfo[];
  readonly rowWorkspaceNames: ReadonlyMap<string, string> | undefined;
}

/**
 * The Inbox's chats: the pinned ones first, then a card per workspace, virtualised by section under
 * the host's status line. The archived chats are a row at the end. Pulling past the top and letting go opens the command
 * palette.
 */
export function InboxList({
  inbox,
  filter,
  actions,
  header,
}: {
  inbox: Inbox;
  filter: InboxFilter;
  actions: InboxActions;
  header?: ReactNode;
}) {
  const scrollLayout = useScrollLayout({ extraBottom: space.turn });
  const { top: headerHeight, bottom, dock, contentBottom: bottomClearance } = scrollLayout.insets;
  const [viewportHeight, setViewportHeight] = useState(0);
  const pullLayout = commandPullLayout({
    viewportHeight,
    headerHeight,
    bottomInset: bottom,
    dockHeight: dock,
    indicatorHeight: sizes.target,
    gap: space.control,
  });
  const pull = useSharedValue(0);
  const openPalette = actions.openPalette;
  const scroll = useAnimatedScrollHandler({
    onScroll: (event) => {
      pull.set(commandPullDistance(event));
    },
    onEndDrag: (event) => {
      if (commandPullFeedback({ distance: commandPullDistance(event), layout: pullLayout }).armed) {
        scheduleOnRN(openPalette);
      }
    },
  });
  const content = inbox.content;
  const sections =
    content.kind === "rows"
      ? chatSections(content.items, inbox.projects, inbox.projectWorkspace)
      : [];
  const archivedLink = content.kind === "rows" && filter.show === "all";

  useStatusAnnouncement(inbox.copy);

  return (
    <ReadingColumn>
      <View
        style={layout.fill}
        onLayout={(event) => setViewportHeight(event.nativeEvent.layout.height)}
      >
        <AnimatedLegendList
          data={sections}
          keyExtractor={(section) => section.key}
          estimatedItemSize={rowHeights.chat * 2}
          renderItem={({ item, index }) => <WorkspaceSection section={item} first={index === 0} />}
          ListHeaderComponent={
            <>
              <StatusLine
                copy={inbox.copy}
                updated={inbox.updated}
                onPress={actions.openConnection}
              />
              {header}
            </>
          }
          ListEmptyComponent={
            content.kind === "rows" ? undefined : (
              <InboxEmpty
                content={content}
                status={inbox.status}
                copy={inbox.copy}
                actions={actions}
              />
            )
          }
          ListFooterComponent={
            content.kind === "rows" ? (
              <Inset>
                <html.div style={styles.utilities}>
                  {content.paging === "complete" ? null : (
                    <UtilityRow
                      label={content.paging === "loading" ? "Loading more chats" : "Show more"}
                      icon="ellipsis.circle"
                      busy={content.paging === "loading"}
                      onPress={inbox.showMore}
                    />
                  )}
                  {archivedLink ? (
                    <UtilityRow
                      label="Archived"
                      icon="archivebox"
                      disclosure
                      onPress={() => actions.show("archived")}
                    />
                  ) : null}
                </html.div>
              </Inset>
            ) : undefined
          }
          style={layout.fill}
          contentContainerStyle={scrollLayout.contentContainerStyle}
          contentInsetAdjustmentBehavior={scrollLayout.contentInsetAdjustmentBehavior}
          scrollIndicatorInsets={scrollLayout.scrollIndicatorInsets}
          alwaysBounceVertical
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          scrollEventThrottle={16}
          onScroll={scroll}
        />
        <View
          pointerEvents="none"
          style={[layout.pullArea, { top: headerHeight, bottom: bottomClearance }]}
        >
          <CommandPullIndicator pull={pull} geometry={pullLayout} />
        </View>
      </View>
    </ReadingColumn>
  );
}

function chatSections(
  items: readonly InboxItem[],
  projects: readonly Project[],
  projectWorkspace: Inbox["projectWorkspace"],
): readonly ChatSection[] {
  const sessions = items.flatMap((item) => (item.kind === "session" ? [item.session] : []));
  const names = new Map(projects.map((project) => [project.workspace, project.name]));
  const { pinned, workspaces } = groupWithPinned(sessions, {
    resolveWorkspace: (session) => projectWorkspace(session.workspace),
  });

  const pinnedSection: ChatSection = {
    key: "pinned",
    name: PINNED,
    symbol: "pin.fill",
    sessions: pinned,
    rowWorkspaceNames: new Map(
      sessions.map((session) => [
        session.workspace,
        names.get(projectWorkspace(session.workspace)) ?? NO_PROJECT,
      ]),
    ),
  };

  return [
    ...(pinned.length === 0 ? [] : [pinnedSection]),
    ...workspaces.map((group): ChatSection => ({
      key: group.workspace,
      name: names.get(group.workspace) ?? NO_PROJECT,
      symbol: "folder",
      sessions: group.items,
      rowWorkspaceNames: undefined,
    })),
  ];
}

function WorkspaceSection({ section, first }: { section: ChatSection; first: boolean }) {
  return (
    <html.section style={[styles.section, first && styles.firstSection]}>
      <Inset>
        <html.div style={styles.sectionBody}>
          <html.div style={styles.header}>
            <Glyph name={section.symbol} size="section" />
            <html.h2 style={[textStyles.sectionLabel, styles.headerName]}>{section.name}</html.h2>
          </html.div>
          <Card>
            {section.sessions.map((session, index) => (
              <SessionRow
                key={session.id}
                session={session}
                project={
                  section.rowWorkspaceNames === undefined
                    ? undefined
                    : (section.rowWorkspaceNames.get(session.workspace) ?? NO_PROJECT)
                }
                last={index === section.sessions.length - 1}
              />
            ))}
          </Card>
        </html.div>
      </Inset>
    </html.section>
  );
}

function UtilityRow({
  label,
  icon,
  busy = false,
  disclosure = false,
  onPress,
}: {
  label: string;
  icon: SFSymbol;
  busy?: boolean;
  disclosure?: boolean;
  onPress: () => void;
}) {
  const theme = useTheme();

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ busy, disabled: busy }}
      disabled={busy}
      onPress={onPress}
    >
      {({ pressed }) => (
        <html.div style={[styles.utility, pressed && styles.utilityPressed]}>
          <html.div style={styles.utilityGlyph} aria-hidden>
            {busy ? (
              <Loader size={iconSizes.row} color={theme.secondaryLabel} />
            ) : (
              <Glyph name={icon} size="row" />
            )}
          </html.div>
          <html.span style={[textStyles.rowLabel, textTones.secondaryLabel, styles.utilityLabel]}>
            {label}
          </html.span>
          <html.div style={styles.utilityGlyph} aria-hidden>
            {disclosure ? <Disclosure /> : null}
          </html.div>
        </html.div>
      )}
    </Pressable>
  );
}

function CommandPullIndicator({
  pull,
  geometry,
}: {
  pull: SharedValue<number>;
  geometry: ReturnType<typeof commandPullLayout>;
}) {
  const [armed, setArmed] = useState(false);

  useAnimatedReaction(
    () => commandPullFeedback({ distance: pull.get(), layout: geometry }).armed,
    (next, previous) => {
      if (next === previous) return;
      scheduleOnRN(setArmed, next);

      if (next) scheduleOnRN(haptic, "selection");
    },
  );

  const feedback = useAnimatedStyle(() => {
    const frame = commandPullFeedback({ distance: pull.get(), layout: geometry });

    return { opacity: frame.opacity, transform: [{ translateY: frame.top }] };
  });

  return (
    <Animated.View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[layout.hint, feedback]}
    >
      <html.div style={[styles.commandPull, armed && styles.commandReady]}>
        <Glyph name="command" size="navigation" tone={armed ? "inkOnSolid" : "secondaryLabel"} />
      </html.div>
    </Animated.View>
  );
}

function useStatusAnnouncement(copy: StatusCopy) {
  const focused = useIsFocused();
  const hostName = useHost().host.name;
  const title = copy.shown ? copy.title : undefined;
  const announced = useRef(title);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- VoiceOver is the outside system kept in step with the connection's words
  useEffect(() => {
    const before = announced.current;
    announced.current = title;

    if (!focused || title === before) return;
    AccessibilityInfo.announceForAccessibilityWithOptions(title ?? `Connected to ${hostName}`, {
      queue: true,
    });
  }, [focused, title, hostName]);
}

const layout = {
  fill: { flex: 1 },
  pullArea: {
    position: "absolute",
    left: 0,
    right: 0,
    overflow: "hidden",
    alignItems: "center",
  },
  hint: {
    position: "absolute",
    top: 0,
    height: sizes.target,
  },
} as const;

const styles = css.create({
  commandPull: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    height: sizes.target,
    minWidth: sizes.target * 2,
    borderRadius: radii.capsule,
    backgroundColor: tokens.buttonFill,
  },
  commandReady: { backgroundColor: tokens.selectedAccent },
  section: { paddingTop: space.turn },
  firstSection: { paddingTop: space.control },
  sectionBody: { display: "flex", flexDirection: "column", gap: space.glyphLabel },
  header: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: FOLDER_GAP,
    paddingInline: space.tight,
  },
  headerName: {
    margin: 0,
    flexShrink: 1,
    minWidth: 0,
    lineClamp: 1,
    textAlign: "start",
  },
  utilities: { display: "flex", flexDirection: "column", paddingTop: space.slot },
  utility: {
    boxSizing: "border-box",
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: space.slot,
    minHeight: sizes.target,
    paddingBlock: space.control,
    paddingInline: space.gutter,
    borderRadius: radii.code,
  },
  utilityGlyph: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    width: sizes.glyphSlot,
    flexShrink: 0,
  },
  utilityLabel: { flexGrow: 1, flexShrink: 1, minWidth: 0, lineClamp: 2, textAlign: "start" },
  utilityPressed: { backgroundColor: tokens.translucentCard },
});
