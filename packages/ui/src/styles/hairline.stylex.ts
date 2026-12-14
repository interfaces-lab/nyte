import { create } from "@stylexjs/stylex";

import { media } from "./schema.stylex.ts";
import { role, strokeWidth } from "./vars.stylex.ts";

const W = strokeWidth.hairline;

const ELEVATION = "var(--nyte-hairline-elevation, 0 0 #0000)";

const FORCED_BLOCK_START =
  "linear-gradient(CanvasText, CanvasText) 1 0 0 0 / 1px 0 0 0 / 0 stretch";

const FORCED_BLOCK_END = "linear-gradient(CanvasText, CanvasText) 0 0 1 0 / 0 0 1px 0 / 0 stretch";

const FORCED_LEFT = "linear-gradient(CanvasText, CanvasText) 0 0 0 1 / 0 0 0 1px / 0 stretch";

const FORCED_RIGHT = "linear-gradient(CanvasText, CanvasText) 0 1 0 0 / 0 1px 0 0 / 0 stretch";

export const hairline = create({
  blockStart: {
    boxShadow: `${ELEVATION}, inset 0 ${W} 0 ${role.strokeQuaternary}`,
    borderImage: { default: null, [media.forcedColors]: FORCED_BLOCK_START },
  },
  blockStartBetween: {
    boxShadow: {
      default: `${ELEVATION}, inset 0 ${W} 0 ${role.strokeQuaternary}`,
      ":first-child": ELEVATION,
    },
    borderImage: {
      default: null,
      [media.forcedColors]: { default: FORCED_BLOCK_START, ":first-child": "none" },
    },
  },
  blockEnd: {
    boxShadow: `${ELEVATION}, inset 0 calc(-1 * ${W}) 0 ${role.strokeQuaternary}`,
    borderImage: { default: null, [media.forcedColors]: FORCED_BLOCK_END },
  },
  inlineStart: {
    boxShadow: {
      default: `${ELEVATION}, inset ${W} 0 0 ${role.strokeQuaternary}`,
      ":dir(rtl)": `${ELEVATION}, inset calc(-1 * ${W}) 0 0 ${role.strokeQuaternary}`,
    },
    borderImage: {
      default: null,
      [media.forcedColors]: { default: FORCED_LEFT, ":dir(rtl)": FORCED_RIGHT },
    },
  },
  forcedInlineEnd: {
    borderImage: {
      default: null,
      [media.forcedColors]: { default: FORCED_RIGHT, ":dir(rtl)": FORCED_LEFT },
    },
  },
  inlineStartAfter: {
    boxShadow: ELEVATION,
    "::after": {
      content: '""',
      position: "absolute",
      inset: 0,
      borderInlineStartWidth: W,
      borderColor: { default: role.strokeQuaternary, [media.forcedColors]: "CanvasText" },
      pointerEvents: "none",
    },
  },
  tableCell: {
    "--_hairline-dir": { default: "1", ":dir(rtl)": "-1" },
    "--_hairline-block-end": { default: W, ":is(tbody > tr:last-child > *)": "0px" },
    "--_hairline-inline-end": { default: W, ":last-child": "0px" },
    boxShadow: `${ELEVATION}, inset 0 calc(-1 * var(--_hairline-block-end)) 0 ${role.strokeQuaternary}, inset calc(-1 * var(--_hairline-dir) * var(--_hairline-inline-end)) 0 0 ${role.strokeQuaternary}`,
    borderImage: {
      default: null,
      [media.forcedColors]:
        "linear-gradient(CanvasText, CanvasText) 1 / 0 calc(var(--_hairline-inline-end) * max(0, var(--_hairline-dir))) var(--_hairline-block-end) calc(var(--_hairline-inline-end) * max(0, -1 * var(--_hairline-dir))) / 0 stretch",
    },
  },
  startsAfter: {
    "::after": {
      content: '""',
      position: "absolute",
      inset: 0,
      borderBlockStartWidth: W,
      borderInlineStartWidth: W,
      borderColor: { default: role.strokeQuaternary, [media.forcedColors]: "CanvasText" },
      pointerEvents: "none",
    },
  },
  endsAfter: {
    "::after": {
      content: '""',
      position: "absolute",
      inset: 0,
      borderBlockEndWidth: W,
      borderInlineEndWidth: W,
      borderColor: { default: role.strokeQuaternary, [media.forcedColors]: "CanvasText" },
      pointerEvents: "none",
    },
  },
  ringAfter: {
    boxShadow: ELEVATION,
    "::after": {
      content: '""',
      position: "absolute",
      inset: 0,
      borderRadius: "inherit",
      boxShadow: `inset 0 0 0 ${W} ${role.strokeQuaternary}`,
      borderWidth: { default: 0, [media.forcedColors]: 1 },
      borderStyle: "solid",
      borderColor: { default: "transparent", [media.forcedColors]: "CanvasText" },
      pointerEvents: "none",
    },
  },
  floatingRing: {
    boxShadow: ELEVATION,
    "::after": {
      content: '""',
      position: "absolute",
      inset: 0,
      borderRadius: "inherit",
      boxShadow: `inset 0 0 0 ${W} ${role.strokeTertiary}, inset 0 0 0 ${W} ${role.bgElevated}`,
      borderWidth: { default: 0, [media.forcedColors]: 1 },
      borderStyle: "solid",
      borderColor: { default: "transparent", [media.forcedColors]: "CanvasText" },
      pointerEvents: "none",
    },
  },
  controlRing: {
    boxShadow: `${ELEVATION}, inset 0 0 0 ${W} ${role.strokeTertiary}`,
    "::after": {
      content: { default: null, [media.forcedColors]: '""' },
      position: "absolute",
      inset: 0,
      borderRadius: "inherit",
      borderWidth: 1,
      borderStyle: "solid",
      borderColor: "CanvasText",
      pointerEvents: "none",
    },
    ":focus-visible::after": { borderColor: "Highlight" },
  },
  pressedRing: {
    "[data-pressed]::after": {
      content: { default: null, [media.forcedColors]: '""' },
      position: "absolute",
      inset: 0,
      borderRadius: "inherit",
      borderWidth: 1,
      borderStyle: "solid",
      borderColor: "Highlight",
      pointerEvents: "none",
    },
  },
  ring: {
    boxShadow: `${ELEVATION}, inset 0 0 0 ${W} ${role.strokeQuaternary}`,
    outlineStyle: { default: null, [media.forcedColors]: "solid" },
    outlineWidth: { default: null, [media.forcedColors]: 1 },
    outlineColor: { default: null, [media.forcedColors]: "CanvasText" },
    outlineOffset: { default: null, [media.forcedColors]: -1 },
  },
});
