import { control, glyph, media, radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { create } from "@stylexjs/stylex";

export const filesChangedStyles = create({
  card: {
    boxSizing: "border-box",
    display: "flex",
    flexDirection: "column",
    width: "100%",
    paddingBlockStart: space.s2,
    paddingBlockEnd: space.s1_5,
    paddingInline: space.s3,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: role.strokeTertiary,
    borderRadius: radius.card,
    backgroundColor: role.bgElevated,
    color: role.contentPrimary,
    fontSize: type.fontBase,
    lineHeight: type.leadingBase,
    letterSpacing: type.letterBase,
  },
  header: {
    display: "flex",
    alignItems: "center",
    gap: space.s3,
    minHeight: control.heightXs,
  },
  title: {
    flex: 1,
    minWidth: 0,
  },
  review: {
    marginBlock: `calc(${space.s0_5} * -1)`,
  },
  list: {
    display: "flex",
    flexDirection: "column",
    margin: 0,
    padding: 0,
    listStyle: "none",
  },
  fileRow: {
    paddingBlock: space.s1_5,
    "--_row-fill": {
      default: "transparent",
      ":hover": { [media.hover]: role.fillTertiary },
      ":focus-within": role.fillTertiary,
      ":active": role.fillSecondary,
    },
    color: role.contentSecondary,
  },
  fileName: {
    letterSpacing: "0.005em",
  },
  patchNote: {
    margin: 0,
    paddingBlock: space.s1,
    color: role.contentTertiary,
  },
  fileIcon: {
    position: "relative",
    insetBlockStart: 1,
    width: glyph.md,
  },
});
