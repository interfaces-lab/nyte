import { create } from "@stylexjs/stylex";
import { radius, space, table } from "@nyte-ai/ui/styles/schema.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";

export const markdownStyles = create({
  heading: { scrollMarginBlockStart: space.s4 },
  pre: { whiteSpace: "pre-wrap", overflowWrap: "anywhere" },
  taskItem: { "--_prose-bullet": "none", position: "relative", listStyleType: "none" },
  checkbox: {
    position: "absolute",
    insetInlineStart: "-1.5em",
    insetBlockStart: "0.2em",
    margin: 0,
    accentColor: role.contentPrimary,
  },
  raw: {
    marginBlock: space.s2,
    marginInline: 0,
    paddingBlock: space.s1_5,
    paddingInline: space.s2_5,
    borderRadius: radius.card,
    backgroundColor: role.bgMutedTranslucent,
    color: role.contentSecondary,
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
    userSelect: "text",
  },
  comment: {
    marginBlock: space.s1,
    marginInline: 0,
    color: role.contentQuaternary,
    fontFamily: type.fontMono,
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
    userSelect: "text",
  },
  tableWrap: {
    marginBlockStart: { default: space.s3, ":first-child": 0 },
    marginBlockEnd: { default: space.s4, ":last-child": 0 },
    width: "100%",
    maxWidth: "100%",
    overflowX: "auto",
    overflowY: "hidden",
    borderRadius: radius.control,
  },
  table: {
    width: "max-content",
    minWidth: "100%",
    maxWidth: "100%",
    borderCollapse: "separate",
    borderSpacing: 0,
  },
  cell: {
    paddingBlock: `calc((${table.rowHeight} - ${type.leadingBase}) / 2)`,
    paddingInline: space.s2_5,
    textAlign: "start",
    verticalAlign: "top",
  },
  headerCell: { backgroundColor: role.bgMutedTranslucent, fontWeight: type.weightSemibold },
  rawInline: {
    paddingInline: space.s0_5,
    borderRadius: radius.indicator,
    backgroundColor: role.bgMutedTranslucent,
    color: role.contentSecondary,
    fontFamily: type.fontMono,
  },
});
