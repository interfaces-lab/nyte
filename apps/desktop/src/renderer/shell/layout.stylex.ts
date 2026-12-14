import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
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
  },
  sidebarSeatWidth: (width: number) => ({ width }),
  sidebarSeatHidden: {
    width: 0,
    pointerEvents: "none",
  },
  resizeHandle: {
    insetBlock: `0 ${shell.cardInset}`,
    insetInlineEnd: `calc(${sidebar.handleWidth} / -2)`,
    width: sidebar.handleWidth,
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
