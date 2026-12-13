import { control, glyph, menu, space } from "@nyte-ai/ui/styles/schema.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { create } from "@stylexjs/stylex";

export const harnessBarStyles = create({
  row: {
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
  mark: {
    flexShrink: 0,
    paddingInline: space.s1,
    color: role.contentTertiary,
    whiteSpace: "nowrap",
    userSelect: "none",
  },
  menu: {
    minWidth: `min(${menu.width}, var(--available-width))`,
    maxWidth: `min(${menu.width}, var(--available-width))`,
  },
  harness: {
    display: "flex",
    alignItems: "center",
  },
  pick: { flex: 1 },
  pin: { flexShrink: 0 },
});
