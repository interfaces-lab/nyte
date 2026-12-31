import { gap, inset, radius } from "@nyte-ai/ui/styles/schema.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { create } from "@stylexjs/stylex";

export const approvalCardStyles = create({
  title: {
    margin: 0,
    color: role.contentPrimary,
    fontWeight: type.weightMedium,
  },
  detail: {
    margin: 0,
    maxHeight: 160,
    overflow: "auto",
    paddingBlock: inset.boxBlock,
    paddingInline: inset.boxInline,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: role.strokeQuaternary,
    borderRadius: radius.control,
    backgroundColor: role.bgBase,
    color: role.contentPrimary,
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
  },
  form: {
    display: "flex",
    alignItems: "center",
    gap: gap.controls,
    minWidth: 0,
  },
  input: {
    flex: 1,
    minWidth: 0,
  },
});
