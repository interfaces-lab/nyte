import type { ViewStyle } from "react-native";
import {
  Extrapolation,
  interpolate,
  useAnimatedStyle,
  useDerivedValue,
} from "react-native-reanimated";
import type { SharedValue } from "react-native-reanimated";
import { COMPOSER } from "./composer-geometry.ts";
import type { CardGeometry } from "./composer-geometry.ts";
import { menu, spacing } from "../ui/theme.ts";

export const ATTACHMENT_MENU = {
  rowHeight: 52,
  padding: spacing.md,
  listRadius: menu.radius + spacing.xs,
  panelRadius: 35,
  panelMargin: spacing.sm,
  panelMaxHeight: 560,
  controlsHeight: 78,
} as const;

/**
 * The composer's glass card as the attachment surface. `progress` grows the card into the item
 * list and `extend` grows the list into a panel. The bottom edge stays on the card's, so the
 * surface rides on the keyboard like the card does.
 */
export function useAttachmentMorph({
  progress,
  extend,
  card,
  listHeight,
  panel,
  topInset,
}: {
  progress: SharedValue<number>;
  extend: SharedValue<number>;
  card: CardGeometry;
  listHeight: number;
  panel: { left: number; width: number };
  topInset: number;
}) {
  const geometry = useDerivedValue(() => {
    const amount = progress.get();
    const expanded = extend.get();
    const closedHeight = card.strip.get() + card.body.get();
    const openHeight = interpolate(
      amount,
      [0, 1],
      [closedHeight, Math.max(closedHeight, listHeight)],
    );

    const panelHeight = Math.max(
      openHeight,
      Math.min(
        ATTACHMENT_MENU.panelMaxHeight,
        card.windowHeight - card.dock.get() - topInset - spacing.sm,
      ),
    );

    const openRadius = interpolate(
      amount,
      [0, 1],
      [COMPOSER.height / 2, ATTACHMENT_MENU.listRadius],
    );

    return {
      left: interpolate(expanded, [0, 1], [card.left, panel.left]),
      width: interpolate(expanded, [0, 1], [card.width, panel.width]),
      height: interpolate(expanded, [0, 1], [openHeight, panelHeight]),
      radius: interpolate(expanded, [0, 1], [openRadius, ATTACHMENT_MENU.panelRadius]),
      bottom: card.dock.get(),
    };
  });

  const surfaceStyle = useAnimatedStyle<ViewStyle>(() => {
    const current = geometry.get();

    return {
      left: current.left,
      bottom: current.bottom,
      width: current.width,
      height: current.height,
      borderRadius: current.radius,
    };
  });

  const radiusStyle = useAnimatedStyle(() => ({ borderRadius: geometry.get().radius }));

  const listStyle = useAnimatedStyle(() => ({
    opacity:
      interpolate(progress.get(), [0.1, 0.45], [0, 1], Extrapolation.CLAMP) *
      interpolate(extend.get(), [0, 0.4], [1, 0], Extrapolation.CLAMP),
  }));

  const panelStyle = useAnimatedStyle(() => ({
    opacity: interpolate(extend.get(), [0.25, 1], [0, 1], Extrapolation.CLAMP),
    transform: [{ scale: interpolate(extend.get(), [0.5, 1], [0.98, 1], Extrapolation.CLAMP) }],
  }));

  return { surfaceStyle, radiusStyle, listStyle, panelStyle };
}
