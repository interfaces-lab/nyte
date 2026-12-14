import { control, menu, space } from "@nyte-ai/ui/styles/schema.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { create } from "@stylexjs/stylex";
import { conversation } from "../theme/schema.stylex.ts";

export const contextBarStyles = create({
  row: {
    display: "flex",
    flex: "1 1 auto",
    alignItems: "center",
    gap: space.s0_5,
    minWidth: 0,
  },
  footer: {
    display: "flex",
    alignItems: "center",
    gap: space.s1,
    minWidth: 0,
    boxSizing: "content-box",
    height: control.heightXs,
    paddingBlock: space.s0_5,
    paddingInline: space.s1,
    borderBlockWidth: space.px,
    borderBlockStyle: "solid",
    borderBlockColor: "transparent",
    color: role.contentSecondary,
    fontSize: type.fontSm,
    lineHeight: type.leadingBase,
  },
  controlLayout: {
    minWidth: 0,
    maxWidth: conversation.composerFooterSegmentMaxWidth,
    flexShrink: 1,
  },
  text: {
    minWidth: 0,
  },
  icon: {
    display: "inline-flex",
    flexShrink: 0,
  },
  footerChevron: {
    color: role.contentTertiary,
  },
  menu: {
    minWidth: `min(${menu.width}, var(--available-width))`,
    maxWidth: `min(${menu.width}, var(--available-width))`,
    maxHeight: `min(${menu.maxHeight}, var(--available-height))`,
  },
  meter: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.s1,
    flexShrink: 0,
    marginInlineStart: "auto",
    paddingInline: space.s1,
    color: role.contentSecondary,
    whiteSpace: "nowrap",
    fontVariantNumeric: "tabular-nums",
  },
  meterValue: {
    color: role.contentSecondary,
  },
  meterDetail: {
    color: role.contentTertiary,
  },
  dialog: { width: "min(400px, calc(100vw - 48px))" },
  dialogBody: { display: "flex", flexDirection: "column", gap: space.s4 },
  dialogField: { display: "flex", flexDirection: "column", gap: space.s1_5 },
  dialogLabel: { color: role.contentSecondary },
  dialogHint: { margin: 0, color: role.contentTertiary },
  dialogError: { margin: 0, overflowWrap: "anywhere" },
  dialogFooter: { display: "flex", justifyContent: "flex-end", gap: space.s2 },
});
