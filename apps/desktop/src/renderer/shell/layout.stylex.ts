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
  /** The band above the cards: the window moves by it. */
  dragBand: {
    position: "absolute",
    insetBlockStart: 0,
    insetInline: 0,
    height: shell.cardInset,
    WebkitAppRegion: "drag",
  },
  sidebarSeat: {
    display: "flex",
    flexDirection: "column",
    minWidth: 0,
    minHeight: 0,
    flexShrink: 0,
  },
  sidebarSeatWidth: (width: number) => ({ width }),
  sidebarSeatHidden: {
    width: 0,
    pointerEvents: "none",
  },
  /** Level with the cards' first row; the traffic lights and the window's head sit over it. */
  sidebarHead: {
    flexShrink: 0,
    height: `calc(${shell.cardInset} + ${shell.headerHeight})`,
    WebkitAppRegion: "drag",
  },
  railSeat: {
    position: "relative",
    flex: 1,
    minHeight: 0,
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
  },
  mainBelowTabRow: { marginBlockStart: 0 },
  mainSidebarHidden: { marginInlineStart: shell.cardInset },
  mainClip: { overflow: "clip" },
});
