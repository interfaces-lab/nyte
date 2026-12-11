import { create } from "@stylexjs/stylex";
import { radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { motion, role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { conversation } from "../theme/schema.stylex.ts";

export const messageScrollerStyles = create({
  frame: {
    position: "relative",
    display: "flex",
    flexDirection: "column",
    flex: 1,
    minHeight: 0,
  },
  viewport: {
    display: "flex",
    flexDirection: "column",
    flex: 1,
    minHeight: 0,
    overflowX: "hidden",
    overflowY: "auto",
    overflowAnchor: "none",
    outlineStyle: "none",
    containerType: "size",
    "--_top-fade": { default: "0px", "[data-top-fade='true']": conversation.edgeFade },
    maskImage:
      "linear-gradient(to bottom, transparent, black var(--_top-fade), black calc(100% - var(--_dock-height, 0px) - var(--_dock-fade, 0px)), transparent calc(100% - var(--_dock-height, 0px)))",
  },
  docked: (height: number) => ({
    "--_dock-height": `${height}px`,
    "--_dock-fade": conversation.edgeFade,
  }),
  content: {
    position: "relative",
    flexGrow: 1,
    flexShrink: 0,
    width: `min(${conversation.measure}, 100%)`,
    marginInline: "auto",
  },
  staticContent: {
    display: "flex",
    flexDirection: "column",
    paddingBlockStart: space.s4,
    paddingBlockEnd: space.s6,
  },
  item: {
    position: "absolute",
    insetInline: 0,
    paddingInline: conversation.gutter,
    paddingTop: { default: conversation.turnGap, ":empty": 0 },
    contain: "layout",
  },
  staticItem: {
    position: "relative",
    paddingInline: conversation.gutter,
    paddingTop: { default: conversation.turnGap, ":empty": 0 },
  },
  itemWithin: { paddingTop: { default: conversation.rowGap, ":empty": 0 } },
  itemSticky: { zIndex: 1 },
  span: { pointerEvents: "none" },
  itemFirst: { paddingTop: 0 },
  button: {
    position: "absolute",
    insetBlockEnd: space.s3,
    left: "50%",
    translate: "-50% 0",
    zIndex: 2,
    opacity: { default: 0, "[data-scroll-shown='true']": 1 },
    visibility: { default: "hidden", "[data-scroll-shown='true']": "visible" },
    pointerEvents: { default: "none", "[data-scroll-shown='true']": "auto" },
    transitionProperty: "opacity, visibility",
    transitionDuration: {
      default: motion.durationFast,
      "@media (prefers-reduced-motion: reduce)": "0s",
    },
    transitionTimingFunction: motion.easeOut,
  },
  emptyState: {
    paddingBlock: space.s8,
    textAlign: "center",
    color: role.contentTertiary,
  },
  inboxCard: {
    display: "flex",
    flexDirection: "column",
    gap: space.s2,
    paddingBlock: space.s2,
    paddingInline: space.s3,
    borderRadius: radius.card,
    backgroundColor: role.bgElevated,
  },
  inboxHeader: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.s2,
    color: role.contentSecondary,
  },
  inboxList: {
    display: "flex",
    flexDirection: "column",
    gap: space.s1_5,
  },
  inboxItem: {
    display: "flex",
    alignItems: "center",
    gap: space.s2,
    minWidth: 0,
  },
  inboxBadge: {
    flexShrink: 0,
    paddingBlock: space.px,
    paddingInline: space.s1_5,
    borderRadius: radius.pill,
    backgroundColor: role.fillTertiary,
    color: role.contentSecondary,
  },
  inboxText: {
    flex: 1,
    minWidth: 0,
    color: role.contentPrimary,
  },
});

export const dividerStyles = create({
  root: {
    display: "flex",
    alignItems: "center",
    gap: space.s2,
    paddingBlock: space.s1,
    color: role.contentPrimary,
  },
  rule: {
    flex: 1,
    height: space.px,
    backgroundColor: role.strokeQuaternary,
  },
  label: { fontWeight: type.weightMedium },
});
