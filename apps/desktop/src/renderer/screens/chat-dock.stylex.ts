import { control, space } from "@nyte-ai/ui/styles/schema.stylex";
import { create } from "@stylexjs/stylex";
import { conversation, tray } from "../theme/schema.stylex.ts";

/** The CSS anchor of the composer at a chat's bottom, which toasts stay clear of. */
export const COMPOSER_ANCHOR = "--nyte-composer";

const SCROLL_SLOT = `calc(${control.heightMd} + ${tray.gap})`;

export const chatDockStyles = create({
  dock: {
    anchorName: COMPOSER_ANCHOR,
    position: "absolute",
    insetInline: conversation.gutter,
    bottom: 0,
    display: "flex",
    flexDirection: "column",
    gap: tray.gap,
    width: `min(calc(${conversation.measure} - 2 * ${conversation.gutter}), calc(100% - 2 * ${conversation.gutter}))`,
    marginInline: "auto",
    "--_scroll-slot": {
      default: null,
      ":has([data-scroll-shown='true']):has(> :nth-child(2)):not(:has(> [data-slot='pills']))":
        SCROLL_SLOT,
      ":has([data-scroll-shown='true']):has(> [data-slot='pills'] [data-slot='tray'] > :not([inert]))":
        SCROLL_SLOT,
    },
  },
  composerGroup: {
    position: "relative",
    display: "flex",
    flexDirection: "column",
    marginBlockStart: "var(--_scroll-slot, 0px)",
  },
  pills: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    columnGap: space.s1_5,
    rowGap: tray.gap,
    width: { default: "fit-content", ":has([data-slot='tray'] > :not([inert]))": "100%" },
    maxWidth: "100%",
  },
});
