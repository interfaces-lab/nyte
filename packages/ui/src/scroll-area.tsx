import { useRender } from "@base-ui/react/use-render";
import { create, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";

import { mergeStyleProps } from "./style.ts";
import type { StyledProps } from "./style.ts";
import type { Restyle } from "./styles/contracts.ts";

const styles = create({
  root: { minWidth: 0, minHeight: 0, overflow: "auto" },
  none: { scrollbarGutter: "auto" },
});

/** The props of {@linkcode ScrollArea}: a `div`'s props, `render`, and the scrollbar's gutter. */
export type ScrollAreaProps = StyledProps<
  useRender.ComponentProps<"div">,
  Restyle<"ScrollArea">
> & {
  /**
   * Where to keep room for the scrollbar: at the end edge, at both edges so centred content stays
   * centred, or nowhere. Defaults to `end`.
   */
  readonly gutter?: "end" | "both" | "none";
};

/**
 * A box that scrolls its content, with a thin scrollbar that shows while the pointer is over it.
 * A scroll that reaches its end stops there instead of moving the page behind it.
 */
export function ScrollArea({
  gutter = "end",
  className,
  render,
  style,
  xstyle,
  ...rest
}: ScrollAreaProps): ReactElement {
  return useRender({
    defaultTagName: "div",
    render,
    props: {
      "data-nyte-scrollport": gutter === "both" ? "balanced" : "",
      ...rest,
      ...mergeStyleProps(
        props(styles.root, gutter === "none" && styles.none, xstyle),
        className,
        style,
      ),
    },
  });
}
