import { layer, media, space } from "@nyte-ai/ui/styles/schema.stylex";
import { motion as motionTokens, role } from "@nyte-ai/ui/styles/vars.stylex";
import { create } from "@stylexjs/stylex";
import { shell, sidebar } from "../theme/schema.stylex.ts";

export const shellLayoutStyles = create({
  shell: {
    display: "flex",
    flexDirection: "column",
    width: "100%",
    height: "100%",
    backgroundColor: role.windowWash,
    backgroundImage: `linear-gradient(${role.sidebarMaterial}, ${role.sidebarMaterial})`,
  },
  stage: {
    display: "flex",
    flex: 1,
    minHeight: 0,
  },
  sidebarSeat: {
    position: "relative",
    minWidth: 0,
    minHeight: 0,
    flexShrink: 0,
    overflow: "clip",
  },
  sidebarSeatWidth: (width: number) => ({ width }),
  sidebarSeatHidden: {
    width: 0,
    pointerEvents: "none",
  },
  sidebarRail: {
    position: "absolute",
    insetBlock: 0,
    insetInlineEnd: 0,
    display: "flex",
    flexDirection: "column",
    minHeight: 0,
    containerType: "inline-size",
    containerName: "nyte-sidebar",
  },
  sidebarRailHidden: {
    visibility: "hidden",
    translate: sidebar.slideOffset,
  },
  resizeHandle: {
    position: "absolute",
    zIndex: layer.sash,
    insetBlock: `0 ${shell.cardInset}`,
    insetInlineEnd: 0,
    width: sidebar.handleWidth,
    cursor: "col-resize",
    touchAction: "none",
    outlineStyle: "none",
    WebkitAppRegion: "no-drag",
    "::after": {
      content: '""',
      position: "absolute",
      insetBlock: 0,
      insetInlineEnd: 0,
      width: 1,
      backgroundColor: "transparent",
      transitionProperty: "background-color",
      transitionDuration: motionTokens.durationFast,
      transitionTimingFunction: motionTokens.easeOut,
    },
    ":hover::after": {
      backgroundColor: {
        [media.hover]: role.strokeTertiary,
      },
    },
    ":focus-visible::after": { backgroundColor: role.strokeSecondary },
  },
  resizeHandleActive: {
    "::after": { backgroundColor: role.strokeSecondary },
  },
  main: {
    display: "flex",
    flexDirection: "column",
    flex: 1,
    minWidth: 0,
    minHeight: 0,
    backgroundColor: role.surfaceMaterial,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: role.strokeQuaternary,
    marginBlockStart: `calc(-1 * ${space.px})`,
    marginInlineStart: `calc(-1 * ${space.px})`,
    marginInlineEnd: `calc(${shell.cardInset} - ${space.px})`,
    marginBlockEnd: `calc(${shell.cardInset} - ${space.px})`,
    borderRadius: shell.cardRadius,
    overflow: "clip",
  },
  mainSidebarHidden: {
    marginInlineStart: `calc(${shell.cardInset} - ${space.px})`,
  },
});
