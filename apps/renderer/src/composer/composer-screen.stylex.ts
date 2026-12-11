import { create } from "@stylexjs/stylex";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";

export const composerScreenStyles = create({
  screen: { display: "flex", flexDirection: "column", flex: 1, minHeight: 0 },
  blank: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    flex: 1,
    minHeight: 0,
  },
  blankColumn: {
    display: "flex",
    flexDirection: "column",
    gap: space.s2,
    width: "min(608px, calc(100% - 40px))",
  },
  blankHint: {
    paddingInlineStart: space.s1,
    color: role.contentSecondary,
    fontSize: type.fontBase,
    lineHeight: type.leadingBase,
  },
  error: {
    paddingInlineStart: space.s1,
    color: role.contentSecondary,
    fontSize: type.fontBase,
    lineHeight: type.leadingBase,
  },
  startRow: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.s2,
    paddingInlineStart: space.s1,
    color: role.contentSecondary,
  },
});
