import type { NativeScrollEvent } from "react-native";

const MAX_PULL = 80;
const VIEWPORT_SHARE = 0.12;

/** The command pull uses the scene above its composer, after the tray has reserved its space. */
export function commandPullLayout({
  viewportHeight,
  headerHeight,
  bottomInset,
  dockHeight,
  indicatorHeight,
  gap,
}: {
  viewportHeight: number;
  headerHeight: number;
  bottomInset: number;
  dockHeight: number;
  indicatorHeight: number;
  gap: number;
}) {
  const availableHeight = Math.max(
    0,
    viewportHeight - headerHeight - Math.max(bottomInset, dockHeight),
  );
  const reveal = indicatorHeight + gap * 2;

  return {
    availableHeight,
    indicatorHeight,
    gap,
    reveal,
    threshold: Math.max(reveal + gap, Math.min(MAX_PULL, availableHeight * VIEWPORT_SHARE)),
  };
}

/** Overscroll with explicit content insets; the native header is content padding. */
export function commandPullDistance({
  contentOffset,
  contentInset,
}: Pick<NativeScrollEvent, "contentOffset" | "contentInset">): number {
  "worklet";

  return Math.max(0, -(contentOffset.y + contentInset.top));
}

/** Keeps the pill inside the revealed gap and clear of both the toolbar and composer. */
export function commandPullFeedback({
  distance,
  layout,
}: {
  distance: number;
  layout: ReturnType<typeof commandPullLayout>;
}) {
  "worklet";

  const fits = layout.availableHeight >= layout.reveal && distance >= layout.reveal;

  return {
    armed: fits && distance >= layout.threshold,
    opacity: fits
      ? Math.min(1, (distance - layout.reveal) / (layout.threshold - layout.reveal))
      : 0,
    top: Math.max(
      layout.gap,
      Math.min(
        (distance - layout.indicatorHeight) / 2,
        layout.availableHeight - layout.indicatorHeight - layout.gap,
      ),
    ),
  };
}
