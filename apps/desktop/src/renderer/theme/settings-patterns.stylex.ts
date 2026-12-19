import { radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { create } from "@stylexjs/stylex";
import { settings } from "./schema.stylex.ts";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";

export const settingsPatterns = create({
  pageTitle: {
    margin: 0,
    color: role.contentPrimary,
    fontSize: type.font2xl,
    fontWeight: type.weightMedium,
    lineHeight: type.leading2xl,
    letterSpacing: 0,
  },
  section: {
    display: "flex",
    flexDirection: "column",
    gap: settings.cardGap,
  },
  sectionHeader: {
    display: "flex",
    flexDirection: "column",
    alignSelf: "stretch",
    gap: space.s1,
    paddingInline: space.s1,
  },
  sectionTitle: {
    margin: 0,
    color: role.contentPrimary,
    fontSize: settings.sectionTitleFont,
    fontWeight: type.weightSemibold,
    lineHeight: settings.sectionTitleLeading,
  },
  sectionDescription: {
    margin: 0,
    color: role.contentSecondary,
    fontSize: settings.descriptionFont,
    lineHeight: settings.descriptionLeading,
  },
  group: {
    display: "flex",
    flexDirection: "column",
    overflow: "clip",
    borderRadius: radius.card,
    backgroundColor: role.bgMutedTranslucent,
  },
  preview: {
    position: "relative",
    marginBlockStart: settings.rowPaddingInline,
    marginInline: settings.rowPaddingInline,
    overflow: "clip",
    borderRadius: radius.control,
    backgroundColor: role.bgBase,
  },
  under: {
    display: "flex",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: space.s4,
    paddingInline: settings.rowPaddingInline,
  },
  note: {
    margin: 0,
    color: role.contentTertiary,
    fontSize: type.fontSm,
    lineHeight: type.leadingSm,
    textWrap: "pretty",
  },
  actions: {
    display: "flex",
    flex: "none",
    gap: space.s2,
    marginInlineStart: "auto",
  },
  rowRule: {
    position: "relative",
    "::before": {
      position: "absolute",
      insetInline: settings.rowPaddingInline,
      insetBlockStart: 0,
      height: 1,
      backgroundColor: role.strokeQuaternary,
      content: '""',
    },
    ":first-child::before": { display: "none" },
    ":is([data-settings-preview] + *)::before": { display: "none" },
  },
  row: {
    display: "flex",
    flexDirection: {
      default: "row",
      "@media (max-width: 500px)": "column",
      "@container (max-width: 500px)": "column",
    },
    flexWrap: "wrap",
    alignItems: {
      default: "center",
      "@media (max-width: 500px)": "stretch",
      "@container (max-width: 500px)": "stretch",
    },
    alignSelf: "stretch",
    gap: {
      default: space.s5,
      "@media (max-width: 500px)": space.s3,
      "@container (max-width: 500px)": space.s3,
    },
    padding: settings.rowPadding,
  },
  rowMinHeight: { minHeight: settings.rowMinHeight },
  rowFrame: {
    display: "flex",
    flexDirection: "column",
    justifyContent: "center",
    minHeight: settings.rowMinHeight,
  },
  rowDetailed: { rowGap: space.s2 },
  rowCopy: {
    display: "flex",
    flexDirection: "column",
    gap: space.s0_5,
    width: {
      default: "auto",
      "@media (max-width: 500px)": "100%",
      "@container (max-width: 500px)": "100%",
    },
    minWidth: 0,
    maxWidth: "100%",
    overflow: "clip",
    flex: {
      default: "1 1 0",
      "@media (max-width: 500px)": "0 0 auto",
      "@container (max-width: 500px)": "0 0 auto",
    },
  },
  rowTitle: {
    overflow: "hidden",
    color: role.contentPrimary,
    fontSize: type.fontBase,
    fontWeight: type.weightRegular,
    lineHeight: type.leadingBase,
    letterSpacing: type.letterBase,
    textOverflow: "ellipsis",
  },
  rowDescription: {
    color: role.contentSecondary,
    fontSize: settings.descriptionFont,
    fontWeight: type.weightRegular,
    lineHeight: settings.descriptionLeading,
    overflowWrap: "break-word",
  },
  rowControl: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: {
      default: "flex-end",
      "@media (max-width: 500px)": "flex-start",
      "@container (max-width: 500px)": "flex-start",
    },
    alignSelf: "stretch",
    width: {
      default: "auto",
      "@media (max-width: 500px)": "100%",
      "@container (max-width: 500px)": "100%",
    },
    minWidth: 0,
    maxWidth: {
      default: settings.controlMaxWidth,
      "@media (max-width: 500px)": "none",
      "@container (max-width: 500px)": "none",
    },
    flex: {
      default: "0 0 auto",
      "@media (max-width: 500px)": "1 1 100%",
      "@container (max-width: 500px)": "1 1 100%",
    },
  },
  rowControlWide: {
    maxWidth: {
      default: 280,
      "@media (max-width: 500px)": "none",
      "@container (max-width: 500px)": "none",
    },
  },
  rowDetail: {
    width: "100%",
    minWidth: 0,
    flex: "1 0 100%",
  },
});
