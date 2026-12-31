import { create } from "@stylexjs/stylex";
import { gap, inset, space } from "@nyte-ai/ui/styles/schema.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";

export const styles = create({
  namedHeldRow: {
    display: "flex",
    gap: gap.icon,
    paddingInline: inset.rowInline,
    backgroundColor: role.bgMuted,
  },
  namedTightRow: {
    display: "flex",
    gap: gap.controls,
    paddingInline: inset.chipInline,
    backgroundColor: role.bgMuted,
  },
  heldRow: {
    display: "flex",
    gap: space.s2,
    paddingInline: space.s3,
    backgroundColor: role.bgMuted,
  },
  tightRow: {
    display: "flex",
    gap: space.s4,
    paddingInline: space.s3,
    backgroundColor: role.bgMuted,
  },
  tightColumn: {
    display: "flex",
    flexDirection: "column",
    rowGap: space.s3,
    paddingBlock: space.s2,
    paddingInline: space.s1,
    backgroundColor: role.fillTertiary,
  },
  tightGrid: {
    display: "grid",
    columnGap: space.s4,
    rowGap: space.s1,
    padding: space.s3,
    backgroundColor: role.bgMutedTranslucent,
  },
  crossAxisOnly: {
    display: "flex",
    gap: space.s2,
    paddingBlock: space.s1,
    paddingInline: space.s2,
    backgroundColor: role.bgMuted,
  },
  unpainted: {
    display: "flex",
    gap: space.s4,
    paddingInline: space.s1,
  },
  clearSurface: {
    display: "flex",
    gap: space.s4,
    paddingInline: space.s1,
    backgroundColor: "transparent",
  },
  conditionalGap: {
    display: "flex",
    gap: { default: space.s4, ":hover": space.s2 },
    paddingInlineStart: space.s2,
    backgroundColor: role.bgMuted,
  },
  notLaidOut: {
    gap: space.s4,
    paddingInline: space.s1,
    backgroundColor: role.bgMuted,
  },
});
