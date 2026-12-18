import { useRender } from "@base-ui/react/use-render";
import { create, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";

import { mergeStyleProps } from "./style.ts";
import type { StyledProps } from "./style.ts";
import { focus } from "./styles/a11y.stylex.ts";
import type { Restyle } from "./styles/contracts.ts";
import { media, radius } from "./styles/schema.stylex.ts";
import { appearance, motion, role } from "./styles/vars.stylex.ts";

const styles = create({
  link: {
    borderRadius: radius.indicator,
    color: role.contentPrimary,
    cursor: appearance.cursorInteractive,
    textDecorationLine: "underline",
    textDecorationColor: {
      default: role.strokeSecondary,
      ":hover": { [media.hover]: "currentColor" },
      ":focus-visible": "currentColor",
    },
    textDecorationThickness: "from-font",
    textUnderlinePosition: "from-font",
    transitionProperty: "text-decoration-color",
    transitionDuration: {
      default: motion.durationFast,
      "@media (prefers-reduced-motion: reduce)": "0s",
    },
    transitionTimingFunction: motion.easeOut,
  },
});

/** The props of {@linkcode Link}: an `a`'s props, and `render` for another element. */
export type LinkProps = StyledProps<useRender.ComponentProps<"a">, Restyle<"Link">>;

/**
 * A link inside a sentence, underlined so it reads as one without relying on colour. Pass a
 * router's link in `render` to navigate inside the app.
 */
export function Link({ className, render, style, xstyle, ...rest }: LinkProps): ReactElement {
  return useRender({
    defaultTagName: "a",
    render,
    props: {
      ...rest,
      ...mergeStyleProps(props(styles.link, focus.ring, xstyle), className, style),
    },
  });
}
