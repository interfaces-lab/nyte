import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { create } from "@stylexjs/stylex";
import { shell, sidebar } from "../theme/schema.stylex.ts";

export const shellLayoutStyles = create({
  shell: {
    position: "relative",
    display: "flex",
    width: "100%",
    height: "100%",
    backgroundColor: role.windowWash,
    backgroundImage: `linear-gradient(${role.sidebarMaterial}, ${role.sidebarMaterial})`,
  },
  shellInactive: {
    "--nyte-shell-edge-light": "0.5",
    backgroundImage: `linear-gradient(${role.sidebarMaterial}, ${role.sidebarMaterial}), linear-gradient(${role.sidebarMaterial}, ${role.sidebarMaterial})`,
  },
  dragBand: {
    position: "absolute",
    insetBlockStart: 0,
    insetInline: 0,
    height: shell.titlebarInset,
    WebkitAppRegion: "drag",
  },
  sidebarSeat: {
    display: "flex",
    flexDirection: "column",
    minWidth: 0,
    minHeight: 0,
    flexShrink: 0,
    transitionProperty: "width",
    transitionDuration: sidebar.resizeDuration,
    transitionTimingFunction: sidebar.resizeEasing,
  },
  sidebarSeatDragging: { transitionDuration: "0s" },
  sidebarSeatWidth: (width: number) => ({ width }),
  sidebarSeatHidden: {
    width: 0,
    pointerEvents: "none",
  },
  railSeat: {
    position: "relative",
    flex: 1,
    minHeight: 0,
  },
  railClip: {
    position: "absolute",
    inset: 0,
    overflow: { default: "clip", ":has([data-state='floating'])": "visible" },
  },
  resizeHandle: {
    insetBlock: `0 ${shell.cardInset}`,
    insetInlineEnd: `calc(${sidebar.handleWidth} / -2)`,
    width: sidebar.handleWidth,
  },
  column: {
    display: "flex",
    flexDirection: "column",
    flex: 1,
    minWidth: 0,
    minHeight: 0,
  },
  main: {
    position: "relative",
    display: "flex",
    flexDirection: "column",
    flex: 1,
    minWidth: 0,
    minHeight: 0,
    marginBlockStart: shell.cardInset,
    marginBlockEnd: shell.cardInset,
    marginInlineEnd: shell.cardInset,
    transitionProperty: "margin-inline-start",
    transitionDuration: sidebar.resizeDuration,
    transitionTimingFunction: sidebar.resizeEasing,
  },
  mainSidebarHidden: { marginInlineStart: shell.cardInset },
  mainClip: { overflow: "clip" },
});
