import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { create } from "@stylexjs/stylex";
import { tray } from "../theme/schema.stylex.ts";

export const questionCardStyles = create({
  questionnaire: {
    marginInline: `calc(-1 * ${tray.rowInset})`,
  },
  header: {
    display: "flex",
    flexShrink: 0,
    alignItems: "center",
    gap: space.s2,
    paddingInlineEnd: space.s1_5,
  },
  summary: {
    flex: 1,
  },
  progress: {
    display: "flex",
    alignItems: "center",
    gap: space.px,
  },
  choices: {
    flex: "1 1 auto",
    overflowY: "auto",
    overscrollBehavior: "contain",
  },
  freeText: {
    paddingInline: tray.rowInset,
    paddingBlockStart: space.s1,
  },
});
