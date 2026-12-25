import { Keyboard, Pressable, useWindowDimensions, View } from "react-native";
import { Link } from "expo-router";
import { useReducedMotion } from "react-native-reanimated";
import { SymbolView } from "expo-symbols";
import { css, html } from "react-strict-dom";
import type { ChatsRow } from "@nyte-ai/sdk/server";
import { formatTimeAgo } from "@nyte-ai/sdk/view";
import type { TaskState } from "@nyte-ai/sdk/view";
import { Glyph } from "../ui/glyph.tsx";
import { NotificationDot } from "../ui/notification-dot.tsx";
import { ProviderTile } from "../ui/provider-tile.tsx";
import { ACCESSIBILITY_FONT_SCALE } from "../ui/row.tsx";
import { SwipeActions } from "../ui/swipe-actions.tsx";
import {
  iconSizes,
  radii,
  sizes,
  space,
  swipeTints,
  textStyles,
  textTones,
  tokens,
  useTheme,
} from "../ui/theme.ts";
import type { SessionActions } from "./session-actions.ts";
import { activityAt, sessionSummary } from "./sessions.ts";
import type { SessionDetail } from "./sessions.ts";
import { Text } from "@nyte-ai/ui/text";

export const sessionRowHeight = 62;

const ROW_BLOCK = 10;

const DETAIL_GAP = 1;

const TRAIL_GAP = 6;

const BADGE = { block: 2, inline: 7, tint: 0.15 } as const;

const WORKING_ANIMATION = {
  repeating: true,
  variableAnimationSpec: { iterative: true, nonReversing: true, dimInactiveLayers: true },
} as const;

export function SessionRow({
  row,
  mark,
  detail,
  last,
  now,
  stale,
  actions,
  listing,
}: {
  row: ChatsRow;
  mark: TaskState;
  detail: SessionDetail;
  now: number;
  stale: boolean;
  actions: SessionActions;
  last: boolean;
  listing?: { readonly folder: string | undefined; readonly settled: boolean };
}) {
  const theme = useTheme();
  const large = useWindowDimensions().fontScale >= ACCESSIBILITY_FONT_SCALE;
  const { title, state, label } = sessionSummary(row, mark, stale);
  const unread = row.unread === true;
  const pinned = row.pinned === true;
  const archived = row.archived === true;
  const time = formatTimeAgo(activityAt(row), now);
  const spoken = new Set([
    title,
    state === "working" || state === "finished" ? undefined : label,
    listing?.folder,
    detail.text,
    unread ? "Unread" : undefined,
    pinned ? "Pinned" : undefined,
    time,
  ]);

  return (
    <SwipeActions
      recycledFor={row.id}
      leading={{
        label: pinned ? "Unpin" : "Pin",
        icon: pinned ? "pin.slash.fill" : "pin.fill",
        tint: swipeTints.pin,
        ink: swipeTints.pinInk,
        run: () => actions.togglePin(row),
      }}
      trailing={{
        label: archived ? "Unarchive" : "Archive",
        icon: archived ? "tray.and.arrow.up.fill" : "archivebox.fill",
        tint: swipeTints.archive,
        ink: swipeTints.archiveInk,
        run: () => actions.toggleArchived(row),
      }}
    >
      <Link href={`/chat/${row.id}`} asChild onPress={() => Keyboard.dismiss()}>
        <Link.Trigger>
          <Pressable
            accessibilityRole="link"
            accessibilityLabel={[...spoken].filter((part) => part !== undefined).join(", ")}
            onPressIn={() => actions.warm(row)}
          >
            {({ pressed }) => (
              <html.div style={[styles.row, pressed && styles.pressed]}>
                <View>
                  <ProviderTile provider={row.model?.provider} size="list" />
                  {unread ? <NotificationDot ring={theme.groupedCard} /> : null}
                </View>
                <html.div style={[styles.body, large && styles.stacked, !last && styles.hairline]}>
                  <html.div style={styles.texts}>
                    <html.span
                      style={[
                        textStyles.listTitle,
                        row.title.trim() === "" && textTones.secondaryLabel,
                        unread && styles.unread,
                        !large && styles.line,
                      ]}
                    >
                      {title}
                    </html.span>
                    {listing === undefined ? (
                      <Text size="base" style={[textTones[detail.tone], !large && styles.line]}>
                        {detail.text}
                      </Text>
                    ) : (
                      <PlacedDetail
                        {...listing}
                        detail={detail}
                        asks={state === "needsYou"}
                        large={large}
                      />
                    )}
                  </html.div>
                  <html.div
                    style={[
                      styles.trail,
                      (large || pinned || listing !== undefined) && styles.trailRow,
                    ]}
                  >
                    {listing !== undefined ? null : state === "needsYou" ? (
                      <html.div style={styles.badge}>
                        <html.div style={styles.badgeFill} />
                        <Text size="sm" weight="medium" style={textTones.link}>
                          {label}
                        </Text>
                      </html.div>
                    ) : state === "working" || state === "retrying" ? (
                      <WorkingMark />
                    ) : null}
                    {pinned ? <Glyph name="pin.fill" size="chevron" tone="secondaryLabel" /> : null}
                    <Text size="sm" tone="tertiary" tabular>
                      {time}
                    </Text>
                  </html.div>
                  {large ? null : (
                    <Glyph name="chevron.right" size="chevron" tone="tertiaryLabel" />
                  )}
                </html.div>
              </html.div>
            )}
          </Pressable>
        </Link.Trigger>
        {sessionMenu(row, actions)}
      </Link>
    </SwipeActions>
  );
}

function PlacedDetail({
  folder,
  settled,
  detail,
  asks,
  large,
}: {
  folder: string | undefined;
  settled: boolean;
  detail: SessionDetail;
  asks: boolean;
  large: boolean;
}) {
  const alone = settled && folder !== undefined;

  return (
    <Text size="base" style={[textTones.tertiaryLabel, !large && styles.lines]}>
      {folder}
      {alone ? null : (
        <>
          {folder === undefined ? null : " \u00B7 "}
          <html.span style={textTones[asks ? "label" : detail.tone]}>{detail.text}</html.span>
        </>
      )}
    </Text>
  );
}

function WorkingMark() {
  const theme = useTheme();
  const still = useReducedMotion();

  return (
    <SymbolView
      name="ellipsis"
      size={iconSizes.status}
      tintColor={theme.tertiaryLabel}
      weight="semibold"
      animationSpec={still ? undefined : WORKING_ANIMATION}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    />
  );
}

// WARNING: a function, not a component: `Link` keeps only a child whose type is exactly `Link.Menu`.
function sessionMenu(row: ChatsRow, actions: SessionActions) {
  const pinned = row.pinned === true;
  const archived = row.archived === true;

  return (
    <Link.Menu>
      <Link.MenuAction icon={pinned ? "pin.slash" : "pin"} onPress={() => actions.togglePin(row)}>
        {pinned ? "Unpin" : "Pin"}
      </Link.MenuAction>
      <Link.MenuAction icon="pencil" onPress={() => actions.rename(row)}>
        Rename…
      </Link.MenuAction>
      {row.unread === true ? (
        <Link.MenuAction icon="envelope.open" onPress={() => actions.markRead(row)}>
          Mark as Read
        </Link.MenuAction>
      ) : null}
      <Link.MenuAction
        icon={archived ? "tray.and.arrow.up" : "archivebox"}
        onPress={() => actions.toggleArchived(row)}
      >
        {archived ? "Unarchive" : "Archive"}
      </Link.MenuAction>
      <Link.MenuAction icon="trash" destructive onPress={() => actions.remove(row)}>
        Delete…
      </Link.MenuAction>
    </Link.Menu>
  );
}

const styles = css.create({
  row: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: space.slot,
    paddingInlineStart: space.gutter,
    backgroundColor: "transparent",
    textDecoration: "none",
  },
  pressed: { backgroundColor: tokens.translucentCard },
  body: {
    boxSizing: "border-box",
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 0,
    minHeight: sessionRowHeight,
    gap: space.control,
    paddingBlock: ROW_BLOCK,
    paddingInlineEnd: space.gutter,
  },
  stacked: { flexDirection: "column", alignItems: "stretch", gap: space.tight },
  hairline: {
    borderBottomWidth: sizes.hairline,
    borderBottomStyle: "solid",
    borderBottomColor: tokens.divider,
  },
  texts: {
    display: "flex",
    flexDirection: "column",
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 0,
    gap: DETAIL_GAP,
  },
  line: { lineClamp: 1, textAlign: "start" },
  lines: { lineClamp: 2, textAlign: "start" },
  unread: { fontWeight: 600 },
  trail: {
    display: "flex",
    flexDirection: "column",
    alignItems: "flex-end",
    flexShrink: 0,
    gap: TRAIL_GAP,
  },
  trailRow: { flexDirection: "row", alignItems: "center", gap: space.tight },
  badge: {
    position: "relative",
    overflow: "hidden",
    paddingBlock: BADGE.block,
    paddingInline: BADGE.inline,
    borderRadius: radii.capsule,
  },
  badgeFill: {
    position: "absolute",
    inset: 0,
    backgroundColor: tokens.accent,
    opacity: BADGE.tint,
  },
});
