import { create, props } from "@stylexjs/stylex";
import type { ComponentProps, ReactElement } from "react";

import { mergeStyleProps } from "./style.ts";
import type { StyledProps } from "./style.ts";
import type { Restyle } from "./styles/contracts.ts";
import { role, strokeWidth } from "./styles/vars.stylex.ts";

const styles = create({
  line: {
    borderStyle: "none",
    height: strokeWidth.hairline,
    margin: 0,
    alignSelf: "stretch",
    backgroundColor: role.strokeTertiary,
  },
});

/** The props of {@linkcode Divider}: an `hr`'s props, without children. */
export type DividerProps = Omit<StyledProps<ComponentProps<"hr">, Restyle<"Divider">>, "children">;

/** A horizontal line that separates two groups of content. */
export function Divider({ className, style, xstyle, ...rest }: DividerProps): ReactElement {
  return <hr {...rest} {...mergeStyleProps(props(styles.line, xstyle), className, style)} />;
}
