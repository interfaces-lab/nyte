import { control, layer, space } from "@nyte-ai/ui/styles/schema.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { create } from "@stylexjs/stylex";
import { shell, sidebar } from "../theme/schema.stylex.ts";

const START_PAST_TRAFFIC_LIGHTS = `max(${shell.trafficLightInset}, 10px)`;

const HEAD_GAP = space.s1;

const START_PAST_HEAD = `calc(${START_PAST_TRAFFIC_LIGHTS} + var(--_head-controls) * (${control.heightMd} + ${HEAD_GAP}) - ${HEAD_GAP} + ${space.s2})`;

export const titlebarStyles = create({
  /** The window's controls, on the row the traffic lights sit on. */
  head: {
    position: "absolute",
    zIndex: layer.chrome,
    insetBlockStart: shell.cardInset,
    insetInlineStart: START_PAST_TRAFFIC_LIGHTS,
    display: "flex",
    alignItems: "center",
    gap: HEAD_GAP,
    height: shell.headerHeight,
  },
  /** Over the open sidebar the row is as wide as the sidebar, so the bell sits at its end. */
  headOpen: {
    width: `calc(var(--_sidebar-width) - ${START_PAST_TRAFFIC_LIGHTS} - ${sidebar.gutter})`,
  },
  sidebarWidth: (width: number) => ({ "--_sidebar-width": `${width}px` }),
  bell: { marginInlineStart: "auto" },
  /** How many controls the head holds, on the shell: the first row clears that many with the sidebar hidden. */
  headControls: (count: number) => ({ "--_head-controls": count }),
  /** With the sidebar hidden and no tab row, the top start card's first row starts past the head. */
  leadClear: { "--nyte-shell-lead-clear": `calc(${START_PAST_HEAD} - ${shell.cardInset})` },
  /** The tabs' own row above the cards; they sit level with the traffic lights. */
  tabRow: {
    position: "relative",
    zIndex: layer.chrome,
    display: "flex",
    alignItems: "center",
    flexShrink: 0,
    minWidth: 0,
    height: `calc(${shell.cardInset} + ${shell.headerHeight})`,
    paddingBlockStart: shell.cardInset,
    paddingInlineEnd: shell.cardInset,
    WebkitAppRegion: "drag",
  },
  tabRowClear: { paddingInlineStart: START_PAST_HEAD },
  control: { display: "inline-flex", flexShrink: 0, WebkitAppRegion: "no-drag" },
  windowInactive: {
    "--nyte-content-primary": role.contentTertiary,
    "--nyte-content-secondary": role.contentTertiary,
  },
});
