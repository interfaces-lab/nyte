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

export type ScrollAreaProps = StyledProps<
  useRender.ComponentProps<"div">,
  Restyle<"ScrollArea">
> & {
  /** Defaults to `end`. */
  readonly gutter?: "end" | "both" | "none";
};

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
