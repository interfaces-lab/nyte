import { control, layer, radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { create } from "@stylexjs/stylex";
import { shell, sidebar } from "../theme/schema.stylex.ts";

const START_PAST_TRAFFIC_LIGHTS = `max(${shell.trafficLightInset}, 10px)`;

const START_BESIDE_HEAD = `calc(${START_PAST_TRAFFIC_LIGHTS} + ${control.heightMd} + ${space.s1})`;

const START_PAST_HEAD = `calc(${START_PAST_TRAFFIC_LIGHTS} + ${control.heightMd} + ${space.s4})`;

export const titlebarStyles = create({
  head: {
    position: "absolute",
    zIndex: layer.chrome,
    insetBlockStart: shell.titlebarInset,
    insetInlineStart: START_PAST_TRAFFIC_LIGHTS,
    display: "flex",
    alignItems: "center",
    height: shell.headerHeight,
  },
  leadClear: { "--nyte-shell-lead-clear": `calc(${START_PAST_HEAD} - ${shell.cardInset})` },
  control: {
    position: "relative",
    display: "inline-flex",
    flexShrink: 0,
    WebkitAppRegion: "no-drag",
  },
  controlEnd: { gap: space.s1, marginInlineStart: "auto" },
  attention: {
    position: "absolute",
    insetBlockStart: space.s0_5,
    insetInlineEnd: space.s0_5,
    width: space.s2,
    height: space.s2,
    borderRadius: radius.pill,
    backgroundColor: role.contentAccent,
    boxShadow: `0 0 0 ${space.s0_5} ${role.bgChrome}`,
    pointerEvents: "none",
  },
  sidebarHead: {
    position: "relative",
    flexShrink: 0,
    height: `calc(${shell.titlebarInset} + ${shell.headerHeight})`,
    overflow: "clip",
    WebkitAppRegion: "drag",
  },
  sidebarControls: (width: number) => ({
    position: "absolute",
    insetBlockStart: shell.titlebarInset,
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
