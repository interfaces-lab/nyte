import { control, layer, radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { create } from "@stylexjs/stylex";
import { shell, sidebar } from "../theme/schema.stylex.ts";

const START_PAST_TRAFFIC_LIGHTS = `max(${shell.trafficLightInset}, 10px)`;

const START_BESIDE_HEAD = `calc(${START_PAST_TRAFFIC_LIGHTS} + ${control.heightMd} + ${space.s1})`;

const START_PAST_HEAD = `calc(${START_PAST_TRAFFIC_LIGHTS} + ${control.heightMd} + ${space.s4})`;

export const titlebarStyles = create({
  /** The sidebar toggle, on the row the traffic lights sit on. Nothing else is pinned there. */
  head: {
    position: "absolute",
    zIndex: layer.chrome,
    insetBlockStart: shell.cardInset,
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
  /** Something waits on the person where the list that says so is out of sight. */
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
   * The sidebar's own controls. The first starts right after the window's toggle, so the switch
   * between Nyte and Nyte Code stands in the same place in both, whatever comes after it. The row
   * keeps the open sidebar's width while the card slides over it, so its controls are covered where
   * they stand.
   */
  sidebarControls: (width: number) => ({
    position: "absolute",
    insetBlockStart: shell.cardInset,
    insetInlineStart: 0,
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.s1,
    boxSizing: "border-box",
    width,
    height: shell.headerHeight,
    paddingInlineStart: START_BESIDE_HEAD,
    paddingInlineEnd: sidebar.gutter,
  }),
  /** Hidden once the card has covered them. */
  sidebarControlsHidden: {
    visibility: "hidden",
    transitionProperty: "visibility",
    transitionDuration: "0s",
    transitionDelay: sidebar.resizeDuration,
  },
  /** The window's own controls and its sidebar, while another window is in front. */
  windowInactive: {
    "--nyte-content-primary": role.contentTertiary,
    "--nyte-content-secondary": role.contentTertiary,
  },
});
