import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Pressable } from "react-native";
import type { NativeScrollEvent } from "react-native";
import { LegendList } from "@legendapp/list/react-native";
import { useHeaderHeight } from "expo-router/react-navigation";
import Animated, {
  Extrapolation,
  interpolate,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
} from "react-native-reanimated";
import type { SharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { css, html } from "react-strict-dom";
import { useHost } from "../computers/host-context.tsx";
import type { StatusCopy } from "../computers/host-status.ts";
import { Glyph } from "../ui/glyph.tsx";
import { haptic } from "../ui/haptics.ts";
import { Inset } from "../ui/layout.tsx";
import { Loader } from "../ui/loader.tsx";
import { rowHeights } from "../ui/row.tsx";
import { StatusLine } from "../ui/status-line.tsx";
import {
  iconSizes,
  opacities,
  sizes,
  space,
  textStyles,
  textTones,
  useTheme,
} from "../ui/theme.ts";
import type { InboxActions } from "./inbox-actions.ts";
import type { Inbox, InboxFilter, InboxItem } from "./inbox-data.ts";
import { InboxEmpty } from "./inbox-empty.tsx";
import { SessionRow } from "./session-row.tsx";

const PALETTE_PULL = 80;

const HINT_FADE_FROM = PALETTE_PULL / 4;

const HEADER_TOP = 14;

/**
 * The Inbox's chats by project, virtualised, under the host's status line and, while one project
 * is chosen, a line that names it. Pulling past the top and letting go opens the command palette.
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
  const pull = useSharedValue(0);
  const content = inbox.content;
  const items = content.kind === "rows" ? content.items : [];

  useStatusAnnouncement(inbox.copy);

  return (
    <LegendList
      data={items}
      keyExtractor={(item) => item.key}
      getItemType={(item) => item.kind}
      estimatedItemSize={rowHeights.tall}
      renderItem={({ item }) => <InboxLine item={item} />}
      ListHeaderComponent={
        <>
          <PaletteHint pull={pull} />
          <StatusLine copy={inbox.copy} updated={inbox.updated} onPress={actions.openConnection} />
          <FilterLine
            inbox={inbox}
            filter={filter}
            onClear={() => actions.chooseProject(undefined)}
          />
        </>
      }
      ListEmptyComponent={
        content.kind === "rows" ? undefined : (
          <InboxEmpty content={content} status={inbox.status} copy={inbox.copy} actions={actions} />
        )
      }
      ListFooterComponent={
        content.kind === "rows" && content.paging !== "complete" ? (
          <ShowMore loading={content.paging === "loading"} onPress={inbox.showMore} />
        ) : undefined
      }
      style={layout.fill}
      contentContainerStyle={items.length === 0 ? layout.grow : layout.content}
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

function InboxLine({ item }: { item: InboxItem }) {
  switch (item.kind) {
    case "project":
      return <ProjectHeader name={item.name} count={item.count} />;
    case "session":
      return <SessionRow session={item.session} last={item.last} />;
    default: {
      const exhaustive: never = item;

      return exhaustive;
    }
  }
}

function ProjectHeader({ name, count }: { name: string; count: number }) {
  return (
    <Inset start="sheet" end="sheet">
      <html.div style={styles.header}>
        <html.h2 style={[textStyles.meta, styles.headerName]}>{name}</html.h2>
        <html.span style={textStyles.meta}>{String(count)}</html.span>
      </html.div>
    </Inset>
  );
}

function FilterLine({
  inbox,
  filter,
  onClear,
}: {
  inbox: Inbox;
  filter: InboxFilter;
  onClear: () => void;
}) {
  if (filter.project === undefined) return null;
  const project = inbox.projects.find((candidate) => candidate.workspace === filter.project)?.name;

  return (
    <Inset start="sheet" end="sheet">
      <html.div style={styles.filter}>
        <Glyph name="folder" size="chip" tone="secondaryLabel" />
        <html.span style={[textStyles.meta, styles.filterText]}>
          {project ?? "One project"}
        </html.span>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Show all projects"
          hitSlop={space.control}
          onPress={onClear}
        >
          {({ pressed }) => (
            <html.span style={[textStyles.meta, textTones.link, pressed && styles.pressed]}>
              All Projects
            </html.span>
          )}
        </Pressable>
      </html.div>
    </Inset>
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
        <Inset start="text">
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
  header: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.control,
    paddingTop: HEADER_TOP,
    paddingBottom: space.tight,
  },
  headerName: { margin: 0, flexShrink: 1, minWidth: 0, lineClamp: 1, textAlign: "start" },
  filter: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: space.glyphLabel,
    paddingTop: space.control,
  },
  filterText: { flexGrow: 1, flexShrink: 1, minWidth: 0, lineClamp: 1, textAlign: "start" },
  more: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: space.glyphLabel,
    minHeight: sizes.target,
  },
  pressed: { opacity: opacities.pressed },
});
