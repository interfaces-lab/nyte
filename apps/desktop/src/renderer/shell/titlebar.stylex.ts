import { control, layer, space, target } from "@nyte-ai/ui/styles/schema.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { create } from "@stylexjs/stylex";
import { shell, sidebar } from "../theme/schema.stylex.ts";
import { workbench } from "../workbench/tokens.stylex.ts";

export const titlebarStyles = create({
  bar: {
    position: "relative",
    zIndex: layer.chrome,
    display: "flex",
    alignItems: "center",
    height: shell.titlebarHeight,
    minHeight: control.heightMd,
    flexShrink: 0,
    WebkitAppRegion: "drag",
  },
  sidebarSlot: {
    display: "flex",
    alignItems: "center",
    gap: space.s2,
    minWidth: "max-content",
    height: "100%",
    flexShrink: 0,
    paddingInlineStart: `max(${shell.trafficLightInset}, 10px)`,
    paddingInlineEnd: space.s2,
    transitionProperty: "width",
    transitionDuration: sidebar.resizeDuration,
    transitionTimingFunction: sidebar.resizeEasing,
  },
  sidebarSlotWidth: (width: number) => ({ width }),
  sidebarSlotHidden: { width: 0, transitionDelay: sidebar.resizeDelay },
  contentArea: {
    display: "flex",
    alignItems: "center",
    flex: 1,
    minWidth: 0,
    height: "100%",
    backgroundColor: "transparent",
  },
  center: {
    display: "flex",
    alignItems: "center",
    flex: 1,
    minWidth: 0,
    height: "100%",
    overflow: "clip",
  },
  trailing: {
    display: "flex",
    alignItems: "center",
    gap: target.gap,
    flexShrink: 0,
    height: "100%",
    paddingInlineEnd: space.s2_5,
  },
  /** The old `workbenchSlotOpen`: as wide as the open workbench panel, which it sits above. */
  workbenchSlotOpen: {
    width: workbench.activeWidth,
    minWidth: 0,
    flexShrink: 1,
    paddingInlineStart: space.s1_5,
  },
  splitGroup: { display: "flex", alignItems: "center", gap: target.gap },
  actionTrack: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: control.heightMd,
    height: control.heightMd,
    flexShrink: 0,
    WebkitAppRegion: "no-drag",
  },
  control: { display: "inline-flex", flexShrink: 0, WebkitAppRegion: "no-drag" },
  windowInactive: {
    "--nyte-content-primary": role.contentTertiary,
    "--nyte-content-secondary": role.contentTertiary,
  },
});
