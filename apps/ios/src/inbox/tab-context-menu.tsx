import { use, useState } from "react";
import { Pressable, StyleSheet, View, useWindowDimensions } from "react-native";
import { GlassView } from "expo-glass-effect";
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { css, html } from "react-strict-dom";
import { PaneWidth } from "../ui/layout.tsx";
import { useReduceTransparency } from "../ui/glass.tsx";
import { runStateTones } from "../ui/run-state.ts";
import { FolderIcon } from "./folder-icon.tsx";
import { StatusGlyph } from "../ui/status-glyph.tsx";
import { opacities, radii, sizes, space, textStyles, textTones, useTheme } from "../ui/theme.ts";
import { useMountEffect } from "../ui/use-mount-effect.ts";
import type { InboxTabName, TabContextItem } from "./tab-context-items.ts";
import { TAB_CONTEXT_LIMIT } from "./tab-context-items.ts";

const MENU_WIDTH = 280;

const MENU_SPRING = { duration: 280, dampingRatio: 0.82 } as const;

const MENU_TIMING = { duration: 150, easing: Easing.bezier(0.23, 1, 0.32, 1) } as const;

const MATERIALIZE_SECONDS = 0.16;

const SCRIM_OPACITY = 0.14;

export interface TabContextAnchor {
  readonly tab: InboxTabName;
  readonly label: string;
  readonly centerX: number;
}

/**
 * Anchored Liquid Glass context menu opened when the user long-presses a bottom tab button.
 * Shows up to 5 recent or in-progress items with live run status, anchored directly above the
 * pressed tab slot and clamped within the window edges.
 *
 * WARNING: never animate `opacity` on a parent of `GlassView` — UIKit drops `UIGlassEffect`
 * under a low ancestor alpha. Animate scale/translation on the outer wrapper, let `GlassView`
 * materialize natively after first layout, and fade only the inner content layer.
 */
export function TabContextMenu({
  anchor,
  items,
  bottomOffset,
  onSelect,
  onDismiss,
}: {
  anchor: TabContextAnchor;
  items: readonly TabContextItem[];
  bottomOffset: number;
  onSelect: (item: TabContextItem) => void;
  onDismiss: () => void;
}) {
  const theme = useTheme();
  const opaque = useReduceTransparency();
  const reduced = useReducedMotion();
  const window = useWindowDimensions();
  const windowWidth = use(PaneWidth) ?? window.width;
  const [laidOut, setLaidOut] = useState(false);
  const progress = useSharedValue(0);

  useMountEffect(() => {
    progress.set(reduced ? withTiming(1, MENU_TIMING) : withSpring(1, MENU_SPRING));
  });

  const menuTransformStyle = useAnimatedStyle(() => {
    const p = progress.get();

    return {
      transform: [
        { translateY: reduced ? 0 : (1 - p) * 12 },
        { scale: reduced ? 1 : 0.92 + 0.08 * p },
      ],
    };
  });

  const contentFadeStyle = useAnimatedStyle(() => ({
    opacity: progress.get(),
  }));

  const backdropStyle = useAnimatedStyle(() => ({
    opacity: progress.get() * SCRIM_OPACITY,
  }));

  const visible = items.slice(0, TAB_CONTEXT_LIMIT);
  const width = Math.min(MENU_WIDTH, windowWidth - space.slot * 2);
  const left = Math.max(
    space.slot,
    Math.min(windowWidth - width - space.slot, anchor.centerX - width / 2),
  );

  return (
    <View
      style={StyleSheet.absoluteFill}
      accessibilityViewIsModal
      onAccessibilityEscape={onDismiss}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Close ${anchor.label} menu`}
        onPress={onDismiss}
        style={StyleSheet.absoluteFill}
      >
        <Animated.View
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, { backgroundColor: theme.label }, backdropStyle]}
        />
      </Pressable>
      <Animated.View
        style={[frame.anchor, { left, width, bottom: bottomOffset }, menuTransformStyle]}
      >
        <GlassView
          glassEffectStyle={
            opaque
              ? "none"
              : {
                  style: laidOut ? "regular" : "none",
                  animate: true,
                  animationDuration: MATERIALIZE_SECONDS,
                }
          }
          isInteractive
          onLayout={laidOut ? undefined : () => setLaidOut(true)}
          style={[
            frame.card,
            opaque && { backgroundColor: theme.elevated, boxShadow: theme.elevatedShadow },
          ]}
        >
          <Animated.View style={contentFadeStyle}>
            <html.div style={styles.header}>
              <html.span style={[textStyles.sectionLabel, textTones.secondaryLabel]}>
                {anchor.label}
              </html.span>
              <html.span style={[textStyles.stamp, textTones.tertiaryLabel]}>
                {visible.length === 0
                  ? "Empty"
                  : `${String(visible.length)} ${visible.length === 1 ? "item" : "items"}`}
              </html.span>
            </html.div>
            {visible.length === 0 ? (
              <html.div style={styles.empty}>
                <html.span style={[textStyles.meta, textTones.secondaryLabel]}>
                  No recent items yet
                </html.span>
              </html.div>
            ) : (
              <View style={frame.list}>
                {visible.map((item) => (
                  <ContextRow key={item.id} item={item} onPress={() => onSelect(item)} />
                ))}
              </View>
            )}
          </Animated.View>
        </GlassView>
      </Animated.View>
    </View>
  );
}

function ContextRow({ item, onPress }: { item: TabContextItem; onPress: () => void }) {
  const quiet = item.status === "finished" || item.status === "neutral";

  return (
    <Pressable
      accessibilityRole="menuitem"
      accessibilityLabel={
        item.timestamp === undefined
          ? `${item.title}, ${item.statusLabel}`
          : `${item.title}, ${item.statusLabel}, ${item.timestamp}`
      }
      onPress={onPress}
      style={({ pressed }) => [frame.row, pressed && frame.rowPressed]}
    >
      <View style={frame.statusSlot}>
        {item.target.kind === "project" ? (
          <FolderIcon
            unavailable={item.target.unavailable}
            waiting={item.status === "needsYou"}
            compact
          />
        ) : (
          <StatusGlyph status={item.status} size="status" quiet={quiet} />
        )}
      </View>
      <View style={frame.rowBody}>
        <html.span style={[textStyles.rowTitle, styles.title]}>{item.title}</html.span>
        <View style={frame.metaRow}>
          <html.span
            style={[
              textStyles.stateWord,
              quiet ? textTones.secondaryLabel : textTones[runStateTones[item.status]],
            ]}
          >
            {item.statusLabel}
          </html.span>
          {item.timestamp === undefined ? null : (
            <html.span style={[textStyles.stamp, textTones.tertiaryLabel]}>
              {`\u00B7 ${item.timestamp}`}
            </html.span>
          )}
        </View>
      </View>
    </Pressable>
  );
}

const frame = StyleSheet.create({
  anchor: { position: "absolute" },
  card: {
    borderRadius: radii.group,
    borderCurve: "continuous",
    padding: space.control,
    overflow: "hidden",
  },
  list: { gap: space.tight / 2 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.control,
    minHeight: sizes.target,
    paddingHorizontal: space.control,
    paddingVertical: space.tight,
    borderRadius: radii.code,
    borderCurve: "continuous",
  },
  rowPressed: { opacity: opacities.pressed },
  statusSlot: {
    width: sizes.target / 2,
    height: sizes.target / 2,
    alignItems: "center",
    justifyContent: "center",
  },
  rowBody: { flex: 1, minWidth: 0, gap: 1 },
  metaRow: { flexDirection: "row", alignItems: "center", gap: space.tight },
});

const styles = css.create({
  header: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingInline: space.control,
    paddingTop: space.tight,
    paddingBottom: space.control,
  },
  empty: {
    paddingInline: space.control,
    paddingBlock: space.slot,
  },
  title: {
    lineClamp: 1,
    textAlign: "start",
  },
});
