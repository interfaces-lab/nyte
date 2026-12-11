import { create } from "@stylexjs/stylex";
import { control, layer, space, target } from "@nyte-ai/ui/styles/schema.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { shell, sidebar } from "../theme/schema.stylex.ts";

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
    width: sidebar.width,
    minWidth: "max-content",
    height: "100%",
    flexShrink: 0,
    paddingInlineStart: `max(${shell.trafficLightInset}, 10px)`,
    paddingInlineEnd: space.s2,
    transitionProperty: "width",
    transitionDuration: sidebar.resizeDuration,
    transitionTimingFunction: sidebar.resizeEasing,
  },
  sidebarSlotHidden: { width: 0, transitionDelay: sidebar.resizeDelay },
  contentArea: {
    display: "flex",
    alignItems: "center",
    flex: 1,
    minWidth: 0,
    height: "100%",
    backgroundColor: role.surfaceMaterial,
  },
  contentAreaBare: { backgroundColor: "transparent" },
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
  /** An inactive window's titlebar dims as the system's own controls do; tertiary is the lowest step text may take. */
  windowInactive: {
    "--nyte-content-primary": role.contentTertiary,
    "--nyte-content-secondary": role.contentTertiary,
  },
  titleSlot: {
    display: "flex",
    alignItems: "center",
    flex: 1,
    minWidth: 0,
    paddingInlineStart: space.s3,
  },
  sessionTitleGroup: {
    display: "flex",
    alignItems: "center",
    gap: space.s1,
    minWidth: 0,
  },
  sessionTitle: { maxWidth: "min(420px, 50vw)", color: role.contentSecondary },
});
