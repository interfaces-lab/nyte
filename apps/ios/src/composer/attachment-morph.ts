import type { ViewStyle } from "react-native";
import {
  Extrapolation,
  interpolate,
  useAnimatedStyle,
  useDerivedValue,
  useReducedMotion,
} from "react-native-reanimated";
import type { SharedValue, WithSpringConfig } from "react-native-reanimated";
import { DEVICE } from "../ui/device.ts";
import { radii, sizes, space } from "../ui/theme.ts";
import { cardTop } from "./composer-geometry.ts";
import type { CardGeometry } from "./composer-geometry.ts";

/**
 * The unified composer-to-attachment morph geometry. The composer capsule itself is the single
 * glass shape: at rest (`progress = 0`) it matches the capsule's exact bounds and `radii.group`,
 * expands upward into the full-width attachment menu (`progress = 1, extend = 0`), and extends
 * smoothly into the Photos grid or Camera viewfinder (`extend = 1`).
 */
export const ATTACHMENT_SURFACE = {
  menuMinWidth: 220,
  menuMaxWidth: 260,
  menuPadding: space.control,
  menuRadius: 32,
  panelRadius: 35,
  edge: space.slot,
  plusDrop: 0.41,
  panelMaxHeight: 560,
  panelMinShare: 0.58,
  composerFadeEnd: 0.34,
  controlsHeight: sizes.target + space.turn,
} as const;

/**
 * The unified morph's springs. Opening settles cleanly in about 300ms with a subtle 1-2% breath,
 * closing returns straight to the composer capsule in under 200ms, and menu <-> panel trades
 * places critically damped in about 300ms.
 */
export const SURFACE_SPRINGS = {
  open: { mass: 1, stiffness: 225, damping: 23 },
  close: { mass: 1, stiffness: 1225, damping: 70 },
  extend: { mass: 1, stiffness: 441, damping: 42 },
} as const satisfies Record<string, WithSpringConfig>;

const DISPLAY_RADIUS = { iPhone: 55, iPad: 18 } as const;

/**
 * The panel's fixed edges. Its top tracks the expanded composer menu unless the menu sits so low
 * that the panel would be shorter than its floor. It covers the keyboard rather than following it.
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

/** The menu fills the composer capsule's width so the capsule morphs upward in place. */
export function menuWidthBounds(cardWidth: number): { min: number; max: number } {
  return { min: cardWidth, max: cardWidth };
}

/**
 * The menu's and the panel's top edges in the window. The menu stays anchored to the composer's
 * bottom edge and expands upward so the composer itself grows into the menu, clamped between the
 * status bar and the panel's bottom.
 */
export function surfaceTops(card: CardGeometry, menuHeight: number, panel: PanelEdges) {
  "worklet";

  const composerBottom = card.windowHeight - card.dock.get();
  const expandedHeight = Math.max(menuHeight, card.strip.get() + card.body.get(), sizes.target);
  const anchored = composerBottom - expandedHeight;
  const menu = Math.max(Math.min(anchored, panel.bottom - expandedHeight), panel.ceiling);

  return { menu, panel: Math.max(Math.min(menu, panel.bottom - panel.minHeight), panel.ceiling) };
}

/**
 * All-in-one composer morph geometry. `progress` morphs the composer capsule itself (`card.left`,
 * `cardTop(card)`, `card.width`, capsule height, `radii.group`) into the open attachment surface.
 * `extend` morphs between the attachment menu and the full Photos / Camera panel. Because the
 * shape starts already materialized at the composer's exact frame, there is never a second glass
 * pill floating over the composer.
 */
export function useSurfaceMorph({
  progress,
  extend,
  card,
  menu,
  panel,
}: {
  progress: SharedValue<number>;
  extend: SharedValue<number>;
  card: CardGeometry;
  menu: { width: number; height: number };
  panel: PanelEdges;
}) {
  const reduced = useReducedMotion();
  const { menuRadius, panelRadius, composerFadeEnd } = ATTACHMENT_SURFACE;

  const shape = useDerivedValue(() => {
    const grown = reduced ? (progress.get() > 0 ? 1 : 0) : progress.get();
    const expanded = reduced ? (extend.get() >= 0.5 ? 1 : 0) : extend.get();
    const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

    const composerHeight = Math.max(card.strip.get() + card.body.get(), sizes.target);
    const composerTop = cardTop(card);
    const menuWidth = card.width;
    const menuHeight = Math.max(menu.height, composerHeight);
    const tops = surfaceTops(card, menuHeight, panel);
    const panelHeight = panel.bottom - tops.panel;

    const openLeft = lerp(card.left, panel.left, expanded);
    const openTop = lerp(tops.menu, tops.panel, expanded);
    const openWidth = lerp(menuWidth, panel.width, expanded);
    const openHeight = lerp(menuHeight, panelHeight, expanded);
    const openTopRadius = lerp(menuRadius, panelRadius, expanded);
    const openBottomRadius = lerp(menuRadius, panel.bottomRadius, expanded);

    return {
      left: lerp(card.left, openLeft, grown),
      top: lerp(composerTop, openTop, grown),
      width: lerp(card.width, openWidth, grown),
      height: lerp(composerHeight, openHeight, grown),
      radius: lerp(radii.group, openTopRadius, grown),
      bottomRadius: lerp(radii.group, openBottomRadius, grown),
      panelHeight,
      grown,
      expanded,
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
      opacity: 1,
    };
  });

  const composerStyle = useAnimatedStyle<ViewStyle>(() => {
    const p = progress.get();
    const opacity = interpolate(
      p,
      reduced ? [0, 0.5] : [0, composerFadeEnd],
      [1, 0],
      Extrapolation.CLAMP,
    );

    return {
      opacity,
      transform: [{ translateY: reduced ? 0 : p * 6 }],
    };
  });

  const menuStyle = useAnimatedStyle<ViewStyle>(() => {
    const p = progress.get();
    const e = extend.get();
    const enterOpacity = interpolate(
      p,
      reduced ? [0, 1] : [0.16, 0.68],
      [0, 1],
      Extrapolation.CLAMP,
    );
    const exitOpacity = interpolate(e, reduced ? [0, 1] : [0, 0.42], [1, 0], Extrapolation.CLAMP);
    const fit = reduced || menu.width <= 0 ? 1 : shape.get().width / menu.width;

    return {
      opacity: enterOpacity * exitOpacity,
      transform: [
        { translateY: reduced ? 0 : (1 - Math.min(Math.max(p, 0), 1)) * 10 },
        ...topLeftScale(fit, menu.width, menu.height),
      ],
    };
  });

  const panelStyle = useAnimatedStyle<ViewStyle>(() => {
    const current = shape.get();
    const p = progress.get();
    const e = extend.get();
    const fit = reduced || panel.width <= 0 ? 1 : current.width / panel.width;
    const panelOpacity =
      interpolate(p, reduced ? [0, 1] : [0.22, 0.72], [0, 1], Extrapolation.CLAMP) *
      interpolate(e, reduced ? [0, 1] : [0.26, 0.82], [0, 1], Extrapolation.CLAMP);

    return {
      height: current.panelHeight,
      opacity: panelOpacity,
      transform: topLeftScale(fit, panel.width, current.panelHeight),
    };
  });

  return { shapeStyle, composerStyle, menuStyle, panelStyle, materialized: true };
}

function topLeftScale(scale: number, width: number, height: number) {
  "worklet";

  return [
    { translateX: (-width / 2) * (1 - scale) },
    { translateY: (-height / 2) * (1 - scale) },
    { scale },
  ];
}
