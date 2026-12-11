import { create } from "@stylexjs/stylex";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { conversation, tray } from "../theme/schema.stylex.ts";

export const activityStyles = create({
  tray: {
    display: "flex",
    flexDirection: "column",
    gap: tray.gap,
    width: "100%",
    maxWidth: conversation.measure,
    marginInline: "auto",
    paddingInline: conversation.gutter,
    paddingBlockEnd: space.s2,
    boxSizing: "border-box",
  },
  pills: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: space.s1_5,
  },
});
