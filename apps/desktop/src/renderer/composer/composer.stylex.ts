import { control, media, radius, space, target } from "@nyte-ai/ui/styles/schema.stylex";
import { motion, role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { create } from "@stylexjs/stylex";
import { conversation } from "../theme/schema.stylex.ts";

const COMPOSER_COMPACT_HEIGHT = 40;
const IMAGE_THUMBNAIL_SIZE = 80;

const FAST_TRANSITION = {
  transitionDuration: {
    default: motion.durationFast,
    "@media (prefers-reduced-motion: reduce)": "0s",
  },
  transitionTimingFunction: motion.easeOut,
} as const;

export const composerStyles = create({
  frame: {
    position: "relative",
    display: "flex",
    flexDirection: "column",
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: {
      default: role.strokeTertiary,
      ":hover": { [media.hover]: role.strokeSecondary },
      ":focus-within": role.strokeSecondary,
    },
    backgroundColor: role.bgElevated,
    transitionProperty: "border-color",
    ...FAST_TRANSITION,
  },
  frameNewChat: {
    gap: space.s1_5,
    minHeight: 106,
    borderRadius: conversation.composerNewChatRadius,
  },
  frameFollowUpCompact: {
    gap: space.s1_5,
    minHeight: COMPOSER_COMPACT_HEIGHT,
    paddingInline: `${space.s2_5} ${space.s2}`,
    borderRadius: radius.pill,
  },
  frameFollowUpExpanded: {
    borderRadius: conversation.composerExpandedRadius,
  },
  attachments: {
    display: "flex",
    gap: space.s2,
    marginBlock: 0,
    marginInline: space.s3,
    paddingBlockStart: space.s1_5,
    paddingInlineStart: 0,
    paddingInlineEnd: space.s1,
    overflowX: "auto",
    scrollPaddingInline: 8,
    listStyleType: "none",
  },
  attachmentsNewChat: {
    paddingBlockStart: space.s4,
  },
  attachment: {
    position: "relative",
    display: "flex",
    flexShrink: 0,
    "--_attachment-remove-opacity": {
      default: 0,
      ":hover": { [media.hover]: 1 },
      ":focus-within": 1,
      "@media (hover: none)": 1,
    },
  },
  attachmentImageFrame: {
    position: "relative",
    display: "inline-flex",
    borderRadius: radius.control,
  },
  attachmentImageBox: {
    display: "block",
    width: IMAGE_THUMBNAIL_SIZE,
    height: IMAGE_THUMBNAIL_SIZE,
    borderRadius: radius.control,
    objectFit: "cover",
  },
  attachmentFile: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.s1_5,
    maxWidth: 240,
    paddingInline: space.s2,
    paddingBlock: space.s1_5,
    borderRadius: radius.control,
    backgroundColor: role.fillTertiary,
    color: role.contentPrimary,
  },
  attachmentRemove: {
    position: "absolute",
    insetBlockStart: 0,
    insetInlineEnd: 0,
    zIndex: 1,
    display: "flex",
    opacity: "var(--_attachment-remove-opacity)",
    transform: "translate(25%, -25%)",
    transitionProperty: "opacity",
    ...FAST_TRANSITION,
  },
  layout: {
    display: "flex",
    flexDirection: "column",
    minWidth: 0,
  },
  layoutNewChat: {
    gap: space.s1_5,
  },
  layoutCompact: {
    display: "grid",
    gridTemplateColumns: `${control.heightMd} minmax(64px, 1fr) minmax(0, auto) auto`,
    gridTemplateAreas: '"add editor model send"',
    alignItems: "center",
    gap: space.s2,
  },
  editor: {
    display: "flex",
    alignItems: "baseline",
    width: "100%",
    minWidth: 0,
  },
  editorCompact: {
    gridArea: "editor",
    minWidth: 64,
    overflow: "clip",
  },
  input: {
    boxSizing: "border-box",
    display: "block",
    width: "100%",
    minWidth: 80,
    flex: 1,
    minHeight: type.leadingLg,
    maxHeight: 200,
    margin: 0,
    padding: 0,
    borderStyle: "none",
    backgroundColor: "transparent",
    outlineStyle: "none",
    resize: "none",
    overflowY: "auto",
    overscrollBehavior: "contain",
    color: role.contentPrimary,
    caretColor: role.contentPrimary,
    fontFamily: type.fontSans,
    fontSize: type.fontLg,
    lineHeight: type.leadingLg,
    letterSpacing: type.letterLg,
    "::placeholder": {
      color: role.contentTertiary,
    },
  },
  inputNewChat: {
    letterSpacing: conversation.letterSpacing,
    minHeight: 64,
    maxHeight: 350,
    paddingBlockStart: space.s2_5,
    paddingInline: space.s3,
  },
  inputNewChatAttached: {
    minHeight: 54,
    maxHeight: 340,
    paddingBlockStart: 0,
  },
  inputCompact: {
    minWidth: 0,
    minHeight: COMPOSER_COMPACT_HEIGHT - 2,
    height: COMPOSER_COMPACT_HEIGHT - 2,
    paddingBlock: space.s1_5,
    paddingBlockStart: space.s2,
    overflowX: "auto",
    overflowY: "hidden",
    whiteSpace: "nowrap",
  },
  inputExpanded: {
    paddingBlockStart: space.s2_5,
    paddingBlockEnd: space.s2,
    paddingInline: space.s3,
  },
  controls: {
    display: "flex",
    alignItems: "center",
    gap: target.gap,
    minHeight: control.heightMd,
  },
  controlsNewChat: {
    paddingInline: space.s3,
    paddingBlockEnd: space.s2,
  },
  controlsExpanded: {
    paddingInline: space.s2,
    paddingBlockEnd: space.s2,
  },
  controlsCompact: {
    display: "contents",
  },
  addButton: {
    display: "inline-flex",
    borderRadius: radius.pill,
    backgroundColor: role.fillTertiary,
  },
  addButtonCompact: {
    gridArea: "add",
  },
  addMenu: {
    width: 260,
    maxWidth: "calc(100vw - 24px)",
  },
  modelSlot: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.s2,
    minWidth: 0,
  },
  modelSlotCompact: {
    gridArea: "model",
    maxWidth: 220,
    overflow: "clip",
    "--_model-detail-display": { default: "inline", "@container (max-width: 480px)": "none" },
  },
  sendActions: {
    display: "flex",
    alignItems: "center",
    gap: space.s2,
    marginInlineStart: "auto",
  },
  sendCompact: {
    gridArea: "send",
  },
});
