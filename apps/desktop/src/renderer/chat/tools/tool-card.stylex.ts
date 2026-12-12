import { create } from "@stylexjs/stylex";
import { control, glyph, media, radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { motion, role, type } from "@nyte-ai/ui/styles/vars.stylex";

const COLOR = {
  transitionProperty: "color, background-color",
  transitionDuration: {
    default: motion.durationFast,
    "@media (prefers-reduced-motion: reduce)": "0s",
  },
  transitionTimingFunction: motion.easeOut,
} as const;

export const toolCardStyles = create({
  glyph: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    width: glyph.sm,
    height: glyph.sm,
  },
  glyphXs: { width: glyph.xs, height: glyph.xs },
  hang: { paddingInlineStart: `calc(${glyph.sm} + ${space.s1_5})` },
  line: {
    display: "flex",
    alignItems: "center",
    gap: space.s1_5,
    minWidth: 0,
    minHeight: control.heightSm,
    color: role.contentSecondary,
    whiteSpace: "nowrap",
  },
  stack: { display: "flex", flexDirection: "column", minWidth: 0 },
  verb: { flexShrink: 0, color: role.contentSecondary },
  subject: {
    minWidth: 0,
    overflow: "hidden",
    textOverflow: "ellipsis",
    color: role.contentPrimary,
  },
  muted: {
    minWidth: 0,
    overflow: "hidden",
    textOverflow: "ellipsis",
    color: role.contentTertiary,
  },
  aside: { flexShrink: 0, color: role.contentTertiary, fontVariantNumeric: "tabular-nums" },
  mono: {
    margin: 0,
    fontFamily: type.fontMono,
    fontSize: type.fontCode,
    lineHeight: type.leadingSm,
    letterSpacing: "normal",
    color: role.contentSecondary,
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
    userSelect: "text",
  },
  failure: { margin: 0, color: role.contentSecondary, whiteSpace: "pre-wrap" },
  card: {
    display: "flex",
    flexDirection: "column",
    minWidth: 0,
    marginBlock: space.s0_5,
    overflow: "clip",
    borderRadius: radius.control,
    backgroundColor: role.bgBase,
  },
  framed: {
    position: "relative",
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: role.strokeQuaternary,
  },
  framedBody: {
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: role.strokeQuaternary,
  },
  header: {
    display: "flex",
    alignItems: "center",
    gap: space.s1_5,
    width: "100%",
    minWidth: 0,
    minHeight: control.heightMd,
    paddingBlock: space.s1,
    paddingInline: space.s2,
    color: role.contentSecondary,
    whiteSpace: "nowrap",
    userSelect: "none",
    backgroundColor: {
      default: "transparent",
      ":hover": { [media.hover]: role.fillTertiary },
    },
    "--_chevron": {
      default: role.contentQuaternary,
      ":hover": { [media.hover]: role.contentTertiary },
    },
    ...COLOR,
  },
  title: { display: "flex", alignItems: "baseline", gap: space.s1, flex: 1, minWidth: 0 },
  chevron: { display: "inline-flex", flexShrink: 0, color: "var(--_chevron)", ...COLOR },
});
