import { create, keyframes } from "@stylexjs/stylex";
import { layer, media, radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { appearance, motion, role, shadow, type } from "@nyte-ai/ui/styles/vars.stylex";

const USER_PROMPT_PADDING_BLOCK = 8;

const USER_IMAGES_GAP = 8;

export const USER_MESSAGE_PREVIEW_LINES = 3.5;

const userPendingIn = keyframes({
  from: { opacity: 0, transform: "translateY(4px)" },
  to: { opacity: 1, transform: "translateY(0)" },
});

const USER_PREVIEW_BLEED_TOP = 2;

export const messageStyles = create({
  end: {
    position: "relative",
    width: "100%",
    minWidth: 0,
    borderRadius: radius.card,
    backgroundColor: role.conversationUserShellBg,
  },
});

export const bubbleStyles = create({
  default: {
    boxSizing: "border-box",
    display: "block",
    width: "100%",
    minWidth: 0,
    paddingBlock: USER_PROMPT_PADDING_BLOCK,
    paddingInline: space.s2_5,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: {
      default: role.strokeTertiary,
      ":has(:focus-visible)": role.strokeSecondary,
      ':hover:has([data-slot="row-primary"])': {
        [media.hover]: role.strokeSecondary,
      },
    },
    borderRadius: radius.card,
    backgroundColor: role.bgElevated,
    boxShadow: "var(--_user-prompt-shadow, none)",
    color: `var(--_user-prompt-color, ${role.contentPrimary})`,
    textAlign: "start",
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
    userSelect: "text",
    cursor: { default: null, ':has([data-slot="row-primary"])': appearance.cursorInteractive },
    outlineStyle: "none",
    transitionProperty: "border-color, box-shadow",
    transitionDuration: {
      default: motion.durationFast,
      "@media (prefers-reduced-motion: reduce)": "0s",
    },
    transitionTimingFunction: motion.easeOut,
  },
});

export const turnStyles = create({
  userSticky: {
    position: { default: "sticky", "[data-sticky-disabled='true']": "relative" },
    zIndex: layer.stickyContent,
    top: 0,
    containerType: "scroll-state",
  },
  userRow: {
    pointerEvents: "auto",
    boxSizing: "border-box",
    width: "100%",
    minWidth: 0,
    paddingTop: space.s2_5,
    marginBottom: space.s1,
    backgroundColor: { default: null, "@container scroll-state(stuck: top)": role.bgBase },
    "--_user-prompt-shadow": {
      default: "none",
      "@container scroll-state(stuck: top)": shadow.shadowSm,
    },
  },
  userPending: {
    "--_user-prompt-color": role.contentTertiary,
    animationName: {
      default: userPendingIn,
      "@media (prefers-reduced-motion: reduce)": "none",
    },
    animationDuration: motion.durationSlow,
    animationTimingFunction: motion.easeOut,
  },
  userImages: {
    display: "flex",
    flexWrap: "wrap",
    gap: USER_IMAGES_GAP,
    paddingBlockEnd: USER_IMAGES_GAP,
  },
  userPreview: { display: "block", minWidth: 0 },
  userPreviewCollapsed: {
    overflow: "clip",
    maxHeight: `calc(${type.leadingLg} * ${USER_MESSAGE_PREVIEW_LINES})`,
  },
  userPreviewFade: {
    maxHeight: `calc(${type.leadingLg} * ${USER_MESSAGE_PREVIEW_LINES} + ${USER_PREVIEW_BLEED_TOP + USER_PROMPT_PADDING_BLOCK}px)`,
    paddingTop: USER_PREVIEW_BLEED_TOP,
    marginTop: -USER_PREVIEW_BLEED_TOP,
    paddingBottom: USER_PROMPT_PADDING_BLOCK,
    marginBottom: -USER_PROMPT_PADDING_BLOCK,
    maskImage: `linear-gradient(to bottom, #000 calc(100% - calc(${type.leadingLg} * ${(USER_MESSAGE_PREVIEW_LINES % 1) + 1} + ${USER_PROMPT_PADDING_BLOCK}px)), transparent 100%)`,
  },
  userPreviewToggle: { marginBlockStart: space.s1 },
  messageControls: {
    display: "flex",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: space.s0_5,
    marginBlockStart: space.s0_5,
    color: role.contentSecondary,
    fontVariantNumeric: "tabular-nums",
  },
  userEdit: {
    display: "flex",
    flexDirection: "column",
    gap: space.s1_5,
    width: "100%",
    minWidth: 0,
  },
  userEditError: {
    minWidth: 0,
    paddingInlineStart: space.s1,
    color: role.contentSecondary,
    fontSize: type.fontXs,
    lineHeight: type.leadingXs,
  },
});
