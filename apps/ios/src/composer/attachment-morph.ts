import { useState } from "react";
import type { ViewStyle } from "react-native";
import {
  Extrapolation,
  interpolate,
  useAnimatedReaction,
  useAnimatedStyle,
  useDerivedValue,
  useReducedMotion,
} from "react-native-reanimated";
import type { SharedValue, WithSpringConfig } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { DEVICE } from "../ui/device.ts";
import { space, sizes } from "../ui/theme.ts";
import { addCenter } from "./composer-geometry.ts";
import type { CardGeometry } from "./composer-geometry.ts";

/**
 * The attachment surface's sizes, measured from the reference recording on a 402pt-wide iPhone
 * and from expo-morphing-menu. The menu is as wide as its widest row, between `menuMinWidth` and
 * `menuMaxWidth`, and hangs so the + sits `plusDrop` of the way down it. Its rows lead with a
 * symbol on a filled circle; `menuPadding` above the first row and below the last sets those
 * circles about as far from the glass's top and bottom as from its leading edge, and
 * `menuRadius` is concentric with them. The panel keeps `edge` from the sides
 * and the bottom, is never shorter than `panelMinShare` of the screen, and ends on a corner
 * concentric with the display's. The glass starts materializing at `materializeAt`, early enough
 * that UIKit's own fade has it showing with the rows once the shape is half grown, as in the
 * reference. `controlsHeight` is what the panel's controls take at its bottom, so its content can
 * scroll clear of them.
 */
export const ATTACHMENT_SURFACE = {
  menuMinWidth: 220,
  menuMaxWidth: 260,
  menuPadding: space.control,
  menuRadius: 38,
  panelRadius: 35,
  edge: space.slot,
  plusDrop: 0.41,
  panelMaxHeight: 560,
  panelMinShare: 0.58,
  originScale: 0.15,
  materializeAt: 0.15,
  controlsHeight: sizes.target + space.turn,
} as const;

/**
 * The surface's springs, fitted to the reference frame by frame. Opening settles in about 300ms
 * with a 1-2% overshoot, closing is critically damped and gone in under 200ms, and the menu and a
 * panel trade places critically damped in about 300ms.
 */
export const SURFACE_SPRINGS = {
  open: { mass: 1, stiffness: 225, damping: 23 },
  close: { mass: 1, stiffness: 1225, damping: 70 },
  extend: { mass: 1, stiffness: 441, damping: 42 },
} as const satisfies Record<string, WithSpringConfig>;

const DISPLAY_RADIUS = { iPhone: 55, iPad: 18 } as const;

/**
 * The panel's fixed edges. Its top is the menu's, so growing into a panel only moves the trailing
 * and bottom edges, unless the menu sits so low that the panel would be shorter than its floor.
 * It covers the keyboard rather than following it.
 */
export interface PanelEdges {
  readonly left: number;
  readonly width: number;
  readonly bottom: number;
  /** The highest the menu or the panel may reach, under the status bar. */
  readonly ceiling: number;
  readonly minHeight: number;
  readonly bottomRadius: number;
  /** How far the panel's controls sit in from its sides and bottom, concentric with its corners. */
  readonly controlInset: number;
}

export function panelEdges(
  window: { width: number; height: number },
  insets: { top: number; bottom: number },
): PanelEdges {
  const { edge, panelMaxHeight, panelMinShare, panelRadius } = ATTACHMENT_SURFACE;

  const bottomRadius =
    insets.bottom > 0 ? Math.max(panelRadius, DISPLAY_RADIUS[DEVICE] - edge) : panelRadius;

  return {
    left: edge,
    width: window.width - edge * 2,
    bottom: window.height - edge,
    ceiling: insets.top + edge,
    minHeight: Math.min(panelMaxHeight, Math.round(window.height * panelMinShare)),
    bottomRadius,
    controlInset: Math.max(bottomRadius - sizes.target / 2, space.slot),
  };
}

/** The menu's width bounds in a composer capsule `cardWidth` wide. */
export function menuWidthBounds(cardWidth: number): { min: number; max: number } {
  const max = Math.min(ATTACHMENT_SURFACE.menuMaxWidth, cardWidth);

  return { min: Math.min(ATTACHMENT_SURFACE.menuMinWidth, max), max };
}

/**
 * The menu's and the panel's top edges in the window, which follow the + as the keyboard moves.
 * The menu hangs from the + as the reference's does, over the composer's leading part and, with
 * the keyboard up, over the keyboard, and stays between the status bar and the panel's bottom.
 */
export function surfaceTops(card: CardGeometry, menuHeight: number, panel: PanelEdges) {
  "worklet";

  const hung = addCenter(card).y - ATTACHMENT_SURFACE.plusDrop * menuHeight;
  const menu = Math.max(Math.min(hung, panel.bottom - menuHeight), panel.ceiling);

  return { menu, panel: Math.max(Math.min(menu, panel.bottom - panel.minHeight), panel.ceiling) };
}

/**
 * The attachment surface's geometry. `progress` opens it: the shape scales up out of the + about
 * its leading edge, a little past full size and back, and its glass materializes as it grows.
 * `extend` trades the menu for a panel: the frame springs from the menu's to the panel's
 * and each side's content is scaled to the frame as it goes while one fades out and the other in.
 * Content keeps its laid-out size throughout and never reflows. Under Reduce Motion the shape takes
 * each frame at once and only the content fades. Under Reduce Transparency the solid fill fades
 * with the content, since there is no glass to materialize.
 */
export function useSurfaceMorph({
  progress,
  extend,
  card,
  menu,
  panel,
  opaque,
}: {
  progress: SharedValue<number>;
  extend: SharedValue<number>;
  card: CardGeometry;
  menu: { width: number; height: number };
  panel: PanelEdges;
  opaque: boolean;
}) {
  const reduced = useReducedMotion();
  const [materialized, setMaterialized] = useState(false);
  const { originScale, materializeAt, menuRadius, panelRadius } = ATTACHMENT_SURFACE;

  useAnimatedReaction(
    () => progress.get() > (reduced ? 0.5 : materializeAt),
    (now, before) => {
      if (now !== before) scheduleOnRN(setMaterialized, now);
    },
  );

  const shape = useDerivedValue(() => {
    const grown = reduced ? (progress.get() > 0 ? 1 : 0) : progress.get();
    const expanded = reduced ? (extend.get() >= 0.5 ? 1 : 0) : extend.get();
    const tops = surfaceTops(card, menu.height, panel);
    const at = (a: number, b: number) => a + (b - a) * expanded;
    const width = at(menu.width, panel.width);
    const height = at(menu.height, panel.bottom - tops.panel);
    const top = at(tops.menu, tops.panel);
    const scale = originScale + (1 - originScale) * grown;
    const anchorY = addCenter(card).y - top;

    return {
      left: at(card.left, panel.left),
      top,
      width,
      height,
      radius: at(menuRadius, panelRadius),
      bottomRadius: at(menuRadius, panel.bottomRadius),
      scale,
      shiftX: (-width / 2) * (1 - scale),
      shiftY: (anchorY - height / 2) * (1 - scale),
    };
  });

  const shapeStyle = useAnimatedStyle<ViewStyle>(() => {
    const current = shape.get();

    return {
      left: current.left,
      top: current.top,
      width: current.width,
      height: current.height,
      borderTopLeftRadius: current.radius,
      borderTopRightRadius: current.radius,
      borderBottomLeftRadius: current.bottomRadius,
      borderBottomRightRadius: current.bottomRadius,
      opacity: opaque
        ? interpolate(progress.get(), reduced ? [0, 1] : [0.3, 0.6], [0, 1], Extrapolation.CLAMP)
        : 1,
      transform: [
        { translateX: current.shiftX },
        { translateY: current.shiftY },
        { scale: current.scale },
      ],
    };
  });

  const menuStyle = useAnimatedStyle<ViewStyle>(() => {
    const fit = reduced ? 1 : shape.get().width / menu.width;

    return {
      opacity:
        interpolate(progress.get(), reduced ? [0, 1] : [0.4, 0.7], [0, 1], Extrapolation.CLAMP) *
        interpolate(extend.get(), reduced ? [0, 1] : [0, 0.45], [1, 0], Extrapolation.CLAMP),
      transform: topLeftScale(fit, menu.width, menu.height),
    };
  });

  const panelStyle = useAnimatedStyle<ViewStyle>(() => {
    const fit = reduced ? 1 : shape.get().width / panel.width;
    const height = panel.bottom - surfaceTops(card, menu.height, panel).panel;

    return {
      height,
      opacity: interpolate(
        extend.get(),
        reduced ? [0, 1] : [0.3, 0.85],
        [0, 1],
        Extrapolation.CLAMP,
      ),
      transform: topLeftScale(fit, panel.width, height),
    };
  });

  return { shapeStyle, menuStyle, panelStyle, materialized };
}

function topLeftScale(scale: number, width: number, height: number) {
  "worklet";

  return [
    { translateX: (-width / 2) * (1 - scale) },
    { translateY: (-height / 2) * (1 - scale) },
    { scale },
  ];
}
