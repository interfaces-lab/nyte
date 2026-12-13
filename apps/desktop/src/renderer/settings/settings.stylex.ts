import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { create } from "@stylexjs/stylex";
import { settings, sidebar } from "../theme/schema.stylex.ts";
import { role } from "@nyte-ai/ui/styles/vars.stylex";

export const settingsStyles = create({
  section: {
    display: { default: "flex", ":not(:has([data-settings-row]))": "none" },
  },
  navigation: {
    display: "flex",
    flexDirection: "column",
    width: "100%",
    minWidth: 0,
    minHeight: 0,
    flex: 1,
    paddingInline: sidebar.gutter,
    paddingBlock: `${space.s1_5} ${space.s3}`,
    userSelect: "none",
  },
  back: { marginBlockEnd: sidebar.sectionGap },
  search: {
    gap: sidebar.rowGap,
    marginBlockEnd: space.s4,
    paddingInline: sidebar.rowPaddingInline,
    flexShrink: 0,
  },
  searchIcon: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: sidebar.iconSlot,
    flexShrink: 0,
  },
  navGroups: {
    display: "flex",
    flexDirection: "column",
    gap: space.s4,
    minHeight: 0,
    overflowY: "auto",
  },
  navList: { display: "flex", flexDirection: "column", gap: sidebar.listGap },
  navItemHighlighted: { "--_row-fill": role.fillTertiary, color: role.contentPrimary },
  emptyNavigation: {
    padding: `${space.s1_5} ${space.s1}`,
    color: role.contentSecondary,
  },
  unselectable: { userSelect: "none" },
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
  panel: { display: "flex", flexDirection: "column", gap: settings.sectionGap },
});
