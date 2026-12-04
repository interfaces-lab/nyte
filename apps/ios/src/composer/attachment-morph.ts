import type { ViewStyle } from "react-native";
import {
  Extrapolation,
  interpolate,
  useAnimatedStyle,
  useDerivedValue,
  useReducedMotion,
} from "react-native-reanimated";
import type { SharedValue } from "react-native-reanimated";
import type { CardGeometry } from "./composer-geometry.ts";
import { space, sizes, radii } from "../ui/theme.ts";

export const ATTACHMENT_POPOVER = {
  width: 220,
  padding: space.slot,
  radius: radii.bubble,
  panelRadius: radii.group,
  panelMaxHeight: 560,
  controlsHeight: sizes.target + space.control * 2,
} as const;

/**
 * The attachment popover. `progress` grows it out of the + inside the capsule into the item list
 * and `extend` grows the list into a panel. Its leading edge stays on the capsule's, and its bottom
 * edge sits one control gap above the capsule, so the composer stays visible and the surface rides
 * on the keyboard with it. Under Reduce Motion the surface keeps each end's size and fades between
 * them instead of growing.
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
  const reduced = useReducedMotion();

  const geometry = useDerivedValue(() => {
    const amount = progress.get();
    const grown = reduced ? 1 : amount;
    const expanded = reduced ? (extend.get() > 0 ? 1 : 0) : extend.get();
    const bottom = card.dock.get() + card.strip.get() + card.body.get() + space.control;
    const openHeight = interpolate(grown, [0, 1], [sizes.target, listHeight]);
    const openWidth = interpolate(grown, [0, 1], [sizes.target, ATTACHMENT_POPOVER.width]);

    const panelHeight = Math.max(
      openHeight,
      Math.min(ATTACHMENT_POPOVER.panelMaxHeight, card.windowHeight - bottom - topInset),
    );

    return {
      left: interpolate(expanded, [0, 1], [space.gutter, panel.left]),
      width: interpolate(expanded, [0, 1], [openWidth, panel.width]),
      height: interpolate(expanded, [0, 1], [openHeight, panelHeight]),
      radius: interpolate(
        expanded,
        [0, 1],
        [ATTACHMENT_POPOVER.radius, ATTACHMENT_POPOVER.panelRadius],
      ),
      opacity: interpolate(amount, [0, reduced ? 1 : 0.25], [0, 1], Extrapolation.CLAMP),
      bottom,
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
      opacity: current.opacity,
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
    transform: [
      {
        scale: reduced ? 1 : interpolate(extend.get(), [0.5, 1], [0.98, 1], Extrapolation.CLAMP),
      },
    ],
  }));

  return { surfaceStyle, radiusStyle, listStyle, panelStyle };
}
