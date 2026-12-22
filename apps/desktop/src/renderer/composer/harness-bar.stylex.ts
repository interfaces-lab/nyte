import { control, glyph, space } from "@nyte-ai/ui/styles/schema.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { create } from "@stylexjs/stylex";

const NARROW = "@container answerers (max-width: 480px)";

export const harnessBarStyles = create({
  row: {
    containerType: { default: null, ":has([data-scroll-strip])": "inline-size" },
    containerName: "answerers",
    display: "flex",
    alignItems: "center",
    gap: space.s0_5,
    minWidth: 0,
    paddingInline: space.s1_5,
  },
  group: {
    display: "flex",
    alignItems: "center",
    gap: space.s0_5,
    minWidth: 0,
  },
  label: {
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    position: { default: null, [NARROW]: "absolute" },
    maxWidth: { default: 160, [NARROW]: 1 },
    clipPath: { default: null, [NARROW]: "inset(50%)" },
  },
  divider: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    width: `calc(${space.s2} + ${space.px})`,
    height: control.heightSm,
    "::after": {
      content: '""',
      width: space.px,
      height: glyph.sm,
      backgroundColor: role.strokeTertiary,
    },
  },
});
