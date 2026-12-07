import { use, useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Pressable } from "react-native";
import type { NativeScrollEvent } from "react-native";
import { LegendList } from "@legendapp/list/react-native";
import { useHeaderHeight } from "expo-router/react-navigation";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Animated, {
  Extrapolation,
  interpolate,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
} from "react-native-reanimated";
import type { SharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { SymbolView } from "expo-symbols";
import type { SFSymbol } from "expo-symbols";
import { css, html } from "react-strict-dom";
import type { SessionInfo } from "@nyte-ai/sdk";
import { useHost } from "../computers/host-context.tsx";
import type { StatusCopy } from "../computers/host-status.ts";
import { Card } from "../ui/card.tsx";
import { Glyph } from "../ui/glyph.tsx";
import { haptic } from "../ui/haptics.ts";
import { DockHeight, Inset } from "../ui/layout.tsx";
import { LitTile } from "../ui/lit-tile.tsx";
import { Loader } from "../ui/loader.tsx";
import { Disclosure, Row, rowHeights } from "../ui/row.tsx";
import { StatusLine } from "../ui/status-line.tsx";
import {
  iconSizes,
  litTile,
  opacities,
  sizes,
  space,
  textStyles,
  textTones,
  useTheme,
} from "../ui/theme.ts";
import type { InboxActions } from "./inbox-actions.ts";
import type { Inbox, InboxFilter, InboxItem, Project } from "./inbox-data.ts";
import { InboxEmpty } from "./inbox-empty.tsx";
import { TRAY_HEIGHT } from "./home-tray.tsx";
import { groupWithPinned } from "./inbox-sections.ts";
import { SessionRow } from "./session-row.tsx";

const PALETTE_PULL = 80;

const HINT_FADE_FROM = PALETTE_PULL / 4;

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
}: {
  inbox: Inbox;
  filter: InboxFilter;
  actions: InboxActions;
}) {
  const restingInset = useHeaderHeight();
  const bottom = useSafeAreaInsets().bottom;
  const dock = use(DockHeight);
  const underTray = dock > 0 ? dock - bottom + TRAY_HEIGHT : TRAY_HEIGHT;
  const pull = useSharedValue(0);
  const content = inbox.content;
  const sections = content.kind === "rows" ? chatSections(content.items, inbox.projects) : [];
  const archivedLink = content.kind === "rows" && filter.show === "all";

  useStatusAnnouncement(inbox.copy);

  return (
    <LegendList
      data={sections}
      keyExtractor={(section) => section.key}
      estimatedItemSize={rowHeights.chat * 2}
      renderItem={({ item, index }) => <WorkspaceSection section={item} first={index === 0} />}
      ListHeaderComponent={
        <>
          <PaletteHint pull={pull} />
          <StatusLine copy={inbox.copy} updated={inbox.updated} onPress={actions.openConnection} />
        </>
      }
      ListEmptyComponent={
        content.kind === "rows" ? undefined : (
          <InboxEmpty content={content} status={inbox.status} copy={inbox.copy} actions={actions} />
        )
      }
      ListFooterComponent={
        content.kind === "rows" ? (
          <>
            {content.paging === "complete" ? null : (
              <ShowMore loading={content.paging === "loading"} onPress={inbox.showMore} />
            )}
            {archivedLink ? <ArchivedLink onPress={() => actions.show("archived")} /> : null}
          </>
        ) : undefined
      }
      style={layout.fill}
      contentContainerStyle={[
        sections.length === 0 ? layout.grow : layout.content,
        { paddingBottom: space.turn + underTray },
      ]}
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      scrollEventThrottle={16}
      onScroll={(event) => pull.set(pullDistance(event.nativeEvent, restingInset))}
      onScrollEndDrag={(event) => {
        if (pullDistance(event.nativeEvent, restingInset) > PALETTE_PULL) actions.openPalette();
      }}
    />
  );
}

function chatSections(
  items: readonly InboxItem[],
  projects: readonly Project[],
): readonly ChatSection[] {
  const sessions = items.flatMap((item) => (item.kind === "session" ? [item.session] : []));
  const names = new Map(projects.map((project) => [project.workspace, project.name]));
  const { pinned, workspaces } = groupWithPinned(sessions);

  const pinnedSection: ChatSection = {
    key: "pinned",
    name: PINNED,
    symbol: "pin.fill",
    sessions: pinned,
    rowWorkspaceNames: names,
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

function ArchivedLink({ onPress }: { onPress: () => void }) {
  return (
    <html.div style={styles.section}>
      <Inset>
        <Card>
          <Row
            onPress={onPress}
            accessibilityLabel="Archived"
            leading={
              <LitTile tint="gray">
                <SymbolView
                  name="archivebox.fill"
                  size={litTile.glyph}
                  tintColor={litTile.ink}
                  weight="semibold"
                />
              </LitTile>
            }
            title={<html.span style={textStyles.listTitle}>Archived</html.span>}
            trailing={<Disclosure />}
            separator={false}
          />
        </Card>
      </Inset>
    </html.div>
  );
}

function ShowMore({ loading, onPress }: { loading: boolean; onPress: () => void }) {
  const theme = useTheme();

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={loading ? "Loading" : "Show more"}
      accessibilityState={{ busy: loading }}
      disabled={loading}
      onPress={onPress}
    >
      {({ pressed }) => (
        <Inset>
          <html.div style={[styles.more, pressed && styles.pressed]}>
            {loading ? (
              <>
                <Loader size={iconSizes.status} color={theme.secondaryLabel} />
                <html.span style={[textStyles.content, textTones.secondaryLabel]}>
                  Loading…
                </html.span>
              </>
            ) : (
              <>
                <html.span style={[textStyles.cardButton, textTones.link]}>Show more</html.span>
                <Glyph name="chevron.down" size="chevron" tone="link" />
              </>
            )}
          </html.div>
        </Inset>
      )}
    </Pressable>
  );
}

function PaletteHint({ pull }: { pull: SharedValue<number> }) {
  const [armed, setArmed] = useState(false);

  useAnimatedReaction(
    () => pull.get() > PALETTE_PULL,
    (next, previous) => {
      if (next === previous) return;
      scheduleOnRN(setArmed, next);

      if (next) scheduleOnRN(haptic, "selection");
    },
  );

  const fade = useAnimatedStyle(() => ({
    opacity: interpolate(pull.get(), [HINT_FADE_FROM, PALETTE_PULL], [0, 1], Extrapolation.CLAMP),
  }));

  return (
    <Animated.View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[layout.hint, fade]}
    >
      <Glyph name="command" size="status" tone={armed ? "label" : "secondaryLabel"} />
      <html.span style={[textStyles.meta, armed ? textTones.label : null]}>
        {armed ? "Release for commands" : "Pull for commands"}
      </html.span>
    </Animated.View>
  );
}

function useStatusAnnouncement(copy: StatusCopy) {
  const hostName = useHost().host.name;
  const title = copy.shown ? copy.title : undefined;
  const announced = useRef(title);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- VoiceOver is the outside system kept in step with the connection's words
  useEffect(() => {
    const before = announced.current;
    announced.current = title;

    if (title === before) return;
    AccessibilityInfo.announceForAccessibilityWithOptions(title ?? `Connected to ${hostName}`, {
      queue: true,
    });
  }, [title, hostName]);
}

function pullDistance(
  { contentOffset, contentInset }: Pick<NativeScrollEvent, "contentOffset" | "contentInset">,
  restingInset: number,
): number {
  return -(contentOffset.y + contentInset.top) - restingInset;
}

const layout = {
  fill: { flex: 1 },
  grow: { flexGrow: 1, paddingBottom: space.turn },
  content: { paddingBottom: space.turn },
  hint: {
    position: "absolute",
    top: -sizes.target,
    left: 0,
    right: 0,
    height: sizes.target,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: space.glyphLabel,
  },
} as const;

const styles = css.create({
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
  more: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: space.glyphLabel,
    minHeight: sizes.target,
    paddingTop: space.control,
    paddingInline: space.tight,
  },
  pressed: { opacity: opacities.pressed },
});
