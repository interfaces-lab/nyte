import { create } from "@stylexjs/stylex";
import { control, media, radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { conversation } from "../theme/schema.stylex.ts";
import { appearance, motion, role, type } from "@nyte-ai/ui/styles/vars.stylex";

const BULLET_SIZE = "5px";

export const proseStyles = create({
  root: {
    "--_prose-citation-color": role.contentAccent,
    display: "flow-root",
    width: "100%",
    minWidth: 0,
    overflowWrap: "anywhere",
    userSelect: "text",
  },
  paragraph: {
    marginInline: 0,
    marginBlockStart: {
      default: conversation.paragraphGap,
      ":is(h1 + p, h2 + p, h3 + p, h4 + p, h5 + p, h6 + p)": space.s1,
      ":is(li > p)": 0,
      ":first-child": 0,
    },
    marginBlockEnd: {
      default: conversation.paragraphGap,
      ":has(+ ul, + ol)": space.s2,
      ":has(+ figure, + blockquote, + [data-prose-table])": space.s3,
      ":is(li > p)": 0,
      ":last-child": 0,
    },
    whiteSpace: "normal",
  },
  heading: {
    marginInline: 0,
    marginBlockStart: { default: type.leadingLg, ":first-child": 0 },
    marginBlockEnd: { default: space.s1, ":last-child": 0 },
    fontWeight: type.weightSemibold,
    lineHeight: type.leadingLg,
    textWrap: "balance",
  },
  h1: {
    marginBlockStart: { default: space.s8, ":first-child": 0 },
    marginBlockEnd: { default: space.s3, ":last-child": 0 },
    fontSize: type.font2xl,
    lineHeight: type.leading2xl,
    letterSpacing: type.letterLg,
  },
  h2: {
    marginBlockStart: { default: space.s6, ":first-child": 0 },
    marginBlockEnd: { default: space.s2, ":last-child": 0 },
    fontSize: type.fontXl,
    lineHeight: type.leadingXl,
    letterSpacing: type.letterLg,
  },
  h3: {
    marginBlockStart: { default: space.s5, ":first-child": 0 },
    marginBlockEnd: { default: space.s1_5, ":last-child": 0 },
    fontSize: type.fontLg,
  },
  h4: { fontSize: "1em", marginBlockStart: { default: space.s3, ":first-child": 0 } },
  h5: { fontSize: "0.866em", color: role.contentSecondary },
  h6: { fontSize: "0.8em", color: role.contentSecondary },
  list: {
    display: "flex",
    flexDirection: "column",
    gap: space.s2,
    marginInline: 0,
    marginBlockStart: { default: space.s2, ":is(li > ul, li > ol)": space.s1, ":first-child": 0 },
    marginBlockEnd: { default: space.s4, ":last-child": 0 },
    paddingInlineStart: space.s6,
  },
  unorderedList: {
    "--_prose-bullet": '""',
    listStyleType: "none",
  },
  orderedList: {
    "--_prose-bullet": "none",
    listStyleType: "decimal",
  },
  listItem: {
    position: "relative",
    whiteSpace: "normal",
    "::before": {
      content: "var(--_prose-bullet)",
      position: "absolute",
      insetBlockStart: `calc((1lh - ${BULLET_SIZE}) / 2)`,
      insetInlineStart: `calc(-1 * (${space.s6} / 2 + ${BULLET_SIZE}))`,
      width: BULLET_SIZE,
      height: BULLET_SIZE,
      borderRadius: radius.pill,
      backgroundColor: "currentColor",
    },
  },
  taskCheckbox: {
    boxSizing: "border-box",
    width: control.height2xs,
    height: control.height2xs,
    marginBlock: `calc((1lh - ${control.height2xs}) / 2) 0`,
    marginInline: `0 ${space.s2}`,
    verticalAlign: "top",
  },
  strong: {
    color: `var(--_prose-strong-color, ${role.contentPrimary})`,
    fontWeight: type.weightSemibold,
  },
  inlineCode: {
    paddingInline: { default: space.s0_5, ":is([data-nyte-linked])": 0 },
    paddingBlock: { default: `${space.s0_5} 0`, ":is([data-nyte-linked])": 0 },
    borderRadius: { default: radius.indicator, ":is([data-nyte-linked])": 0 },
    backgroundColor: { default: role.bgMuted, ":is([data-nyte-linked])": "transparent" },
    color: "inherit",
    fontFamily: type.fontMono,
    fontSize: type.fontCode,
    letterSpacing: type.letterBase,
    lineHeight: type.leadingCode,
    whiteSpace: "break-spaces",
    overflowWrap: "break-word",
    wordBreak: "normal",
    boxDecorationBreak: "clone",
  },
  link: {
    color: role.contentSecondary,
    backgroundColor: {
      default: "transparent",
      ":hover": {
        [media.hover]: role.fillTertiary,
      },
    },
    display: "inline",
    marginInline: `calc(${space.s0_5} * -1)`,
    paddingInline: space.s0_5,
    paddingBlock: space.s0_5,
    borderRadius: radius.indicator,
    fontWeight: type.weightMedium,
    textDecorationLine: "none",
    boxDecorationBreak: "clone",
    cursor: appearance.cursorInteractive,
    transitionProperty: "background-color, color",
    transitionDuration: {
      default: motion.durationFast,
      "@media (prefers-reduced-motion: reduce)": "0s",
    },
    transitionTimingFunction: motion.easeOut,
  },
  citation: {
    marginInline: `calc(${space.s0_5} * -1)`,
    paddingBlock: space.s0_5,
    backgroundColor: {
      default: `color-mix(in srgb, ${role.buttonFill} 6%, transparent)`,
      ":hover": { [media.hover]: role.fillTertiary },
    },
    color: "var(--_prose-citation-color)",
    textDecorationLine: "none",
    cursor: appearance.cursorInteractive,
    transitionProperty: "background-color",
    transitionDuration: {
      default: motion.durationFast,
      "@media (prefers-reduced-motion: reduce)": "0s",
    },
    transitionTimingFunction: motion.easeOut,
  },
  webLink: {
    textDecorationLine: "underline",
    textDecorationColor: {
      default: role.strokeSecondary,
      ":hover": { [media.hover]: "currentColor" },
    },
    textDecorationThickness: "from-font",
    textUnderlinePosition: "from-font",
  },
  linkIcon: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: "1em",
    height: "1em",
    marginInlineEnd: "0.3em",
    overflow: "visible",
    verticalAlign: "middle",
    transform: "translateY(-0.085em)",
    userSelect: "none",
  },
  blockquote: {
    marginInline: 0,
    marginBlockStart: { default: space.s3, ":first-child": 0 },
    marginBlockEnd: { default: space.s4, ":last-child": 0 },
    paddingInlineStart: space.s3,
    borderInlineStartWidth: 2,
    borderInlineStartStyle: "solid",
    borderInlineStartColor: role.strokeTertiary,
    color: role.contentSecondary,
  },
  rule: {
    width: "100%",
    height: 1,
    marginBlock: space.s2,
    borderStyle: "none",
    backgroundColor: role.strokeQuaternary,
  },
  tableHost: {
    marginBlockStart: { default: space.s3, ":first-child": 0 },
    marginBlockEnd: { default: space.s4, ":last-child": 0 },
  },
  imageLabel: { color: role.contentSecondary },
});

export const codeSlotStyles = create({
  slot: {
    marginBlockStart: { default: space.s2, ":first-child": 0 },
    marginBlockEnd: { default: space.s2, ":last-child": 0 },
    marginInline: 0,
  },
});
