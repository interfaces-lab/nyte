import { control, layer, radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { create } from "@stylexjs/stylex";
import { shell, sidebar } from "../theme/schema.stylex.ts";

const START_PAST_TRAFFIC_LIGHTS = `max(${shell.trafficLightInset}, 10px)`;

const HEAD_BLOCK_START = `calc(${shell.cardInset} - 1px)`;

const START_PAST_HEAD = `calc(${START_PAST_TRAFFIC_LIGHTS} + ${control.heightMd} + ${space.s4})`;

export const titlebarStyles = create({
  /** The sidebar toggle, on the row the traffic lights sit on. Nothing else is pinned to the window. */
  head: {
    position: "absolute",
    zIndex: layer.chrome,
    insetBlockStart: HEAD_BLOCK_START,
    insetInlineStart: START_PAST_TRAFFIC_LIGHTS,
    display: "flex",
    alignItems: "center",
    height: shell.headerHeight,
  },
  /** With the sidebar hidden, the top start card's first row starts past the head. */
  leadClear: { "--nyte-shell-lead-clear": `calc(${START_PAST_HEAD} - ${shell.cardInset})` },
  control: {
    position: "relative",
    display: "inline-flex",
    flexShrink: 0,
    WebkitAppRegion: "no-drag",
  },
  /** Something waits on the person while the sidebar, and its bell, is hidden. */
  attention: {
    position: "absolute",
    insetBlockStart: space.s0_5,
    insetInlineEnd: space.s0_5,
    width: space.s2,
    height: space.s2,
    borderRadius: radius.pill,
    backgroundColor: role.buttonFill,
    boxShadow: `0 0 0 ${space.s0_5} ${role.bgChrome}`,
    pointerEvents: "none",
  },
  /** The sidebar's first row, level with the cards' first row: the window moves by it. */
  sidebarHead: {
    position: "relative",
    flexShrink: 0,
    height: `calc(${shell.cardInset} + ${shell.headerHeight})`,
    overflow: "clip",
    WebkitAppRegion: "drag",
  },
  /**
   * The sidebar's own controls, ending where its rows end. The row keeps the open sidebar's width
   * while the card slides over it, so its controls are covered where they stand.
   */
  sidebarControls: (width: number) => ({
    position: "absolute",
    insetBlockStart: HEAD_BLOCK_START,
    insetInlineStart: 0,
    display: "flex",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: space.s1,
    boxSizing: "border-box",
    width,
    height: shell.headerHeight,
    paddingInlineEnd: sidebar.gutter,
  }),
  /** Hidden once the card has covered them. */
  sidebarControlsHidden: {
    visibility: "hidden",
    transitionProperty: "visibility",
    transitionDuration: "0s",
    transitionDelay: sidebar.resizeDuration,
  },
  windowInactive: {
    "--nyte-content-primary": role.contentTertiary,
    "--nyte-content-secondary": role.contentTertiary,
  },
});
