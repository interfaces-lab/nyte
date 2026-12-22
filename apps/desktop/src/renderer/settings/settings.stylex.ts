import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { create } from "@stylexjs/stylex";
import { settings } from "../theme/schema.stylex.ts";

export const settingsStyles = create({
  valueField: { width: settings.controlMaxWidth, maxWidth: "100%" },
  section: {
    display: { default: "flex", ":not(:has([data-settings-row]))": "none" },
  },
  content: {
    flex: 1,
    minWidth: 0,
    minHeight: 0,
    overflowY: "auto",
  },
  contentInner: {
    display: "flex",
    flexDirection: "column",
    containerType: "inline-size",
    gap: settings.sectionGap,
    width: `min(${settings.contentWidth}, calc(100% - 2 * ${settings.contentGutter}))`,
    minHeight: "100%",
    marginInline: "auto",
    paddingBlock: settings.pagePaddingBlock,
  },
  titleRow: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    flexWrap: "wrap",
    gap: space.s2,
    paddingInline: space.s1,
  },
});
