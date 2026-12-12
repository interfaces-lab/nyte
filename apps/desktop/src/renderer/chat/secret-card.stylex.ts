import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { create } from "@stylexjs/stylex";

export const secretCardStyles = create({
  group: {
    display: "flex",
    flexDirection: "column",
    gap: space.s1,
  },
  heading: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    columnGap: space.s2,
    rowGap: space.s1,
  },
  page: {
    marginInlineStart: "auto",
  },
  title: {
    display: "flex",
    flex: "1 1 auto",
    alignItems: "center",
    gap: space.s1_5,
    minWidth: 0,
    margin: 0,
    color: role.contentPrimary,
    fontWeight: type.weightSemibold,
  },
  glyph: {
    display: "inline-flex",
    color: role.contentSecondary,
  },
  lifetime: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.s1_5,
  },
  caution: {
    display: "inline-flex",
    color: role.contentTertiary,
  },
});
