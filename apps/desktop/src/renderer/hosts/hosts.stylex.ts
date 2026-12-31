import { control, gap, space } from "@nyte-ai/ui/styles/schema.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { create } from "@stylexjs/stylex";

export const hostStyles = create({
  form: { display: "flex", flexDirection: "column", gap: space.s4 },
  field: { display: "flex", flexDirection: "column", gap: gap.stack },
  label: { color: role.contentSecondary },
  error: { margin: 0, overflowWrap: "anywhere" },
  waiting: {
    display: "flex",
    alignItems: "center",
    gap: gap.controls,
    minHeight: control.heightMd,
  },
  code: { fontVariantNumeric: "tabular-nums" },
  path: { color: role.contentSecondary, overflowWrap: "anywhere" },
  list: { height: 260, overflowY: "auto", overscrollBehavior: "contain" },
  names: { margin: 0, paddingInlineStart: space.s4, color: role.contentSecondary },
});
