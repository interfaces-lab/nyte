import { button, control, space } from "@nyte-ai/ui/styles/schema.stylex";
import { type } from "@nyte-ai/ui/styles/vars.stylex";
import { create } from "@stylexjs/stylex";
import { tray } from "../theme/schema.stylex.ts";

export const QUESTION_LINES = 4;

const CRISP_LINES = 2;

export const questionCardStyles = create({
  questionnaire: {
    marginInline: `calc(-1 * ${tray.rowInset})`,
  },
  header: {
    display: "flex",
    flexShrink: 0,
    alignItems: "center",
    gap: space.s3,
    paddingInlineEnd: space.s1,
  },
  summary: {
    flex: 1,
  },
  question: {
    position: "relative",
    display: "flex",
    flexDirection: "column",
    alignItems: "flex-start",
    flexShrink: 0,
    minWidth: 0,
  },
  questionClip: {
    alignSelf: "stretch",
    minWidth: 0,
  },
  questionClipped: {
    overflow: "clip",
    maxHeight: `calc(${type.leadingBase} * ${QUESTION_LINES})`,
  },
  questionFade: {
    maskImage: `linear-gradient(to bottom, #000 calc(${type.leadingBase} * ${CRISP_LINES}), transparent calc(${type.leadingBase} * ${QUESTION_LINES - 0.5}))`,
  },
  questionBlur: {
    position: "absolute",
    insetInline: 0,
    top: `calc(${type.leadingBase} * ${CRISP_LINES})`,
    height: `calc(${type.leadingBase} * ${QUESTION_LINES - CRISP_LINES})`,
    pointerEvents: "none",
    // oxlint-disable-next-line nyte-design/material-blur -- a progressive blur over the fading lines of a long question, not a glass material
    backdropFilter: "blur(2px)",
    maskImage: "linear-gradient(to bottom, transparent, #000)",
  },
  more: {
    position: "absolute",
    insetInlineStart: `calc(${space.s1_5} - ${button.paddingInlineXs})`,
    top: `calc(${type.leadingBase} * ${QUESTION_LINES - 1} + (${type.leadingBase} - ${control.heightXs}) / 2)`,
  },
  less: {
    marginBlockStart: space.s1,
    marginInlineStart: `calc(${space.s1_5} - ${button.paddingInlineXs})`,
  },
  choices: {
    flex: "1 1 auto",
    overflowY: "auto",
    overscrollBehavior: "contain",
  },
});
