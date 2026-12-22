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
  /** Another window is in front: less of the desktop shows through, and the cards' edges dim. */
  shellInactive: {
    "--nyte-shell-edge-light": "0.5",
    backgroundImage: `linear-gradient(${role.sidebarMaterial}, ${role.sidebarMaterial}), linear-gradient(${role.sidebarMaterial}, ${role.sidebarMaterial})`,
  },
  /** The band above the cards: the window moves by it. */
  dragBand: {
    position: "absolute",
    insetBlockStart: 0,
    insetInline: 0,
    height: shell.cardInset,
    WebkitAppRegion: "drag",
  },
  /**
   * The seat's width is the card's leading edge. Opening and closing moves that edge on the
   * sidebar's spring, while what the seat holds keeps the open width and stays where it is.
   */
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
  /** A drag sets the width itself, frame by frame. */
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
  /**
   * The card covers the docked rail as the seat narrows. A floating rail reaches out over the
   * content instead.
   */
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
  /** The stage: its content draws its own cards on the window, or `mainCard` draws one around it. */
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
