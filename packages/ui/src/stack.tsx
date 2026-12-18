import { create, props } from "@stylexjs/stylex";
import type { ComponentProps, ReactElement } from "react";

import { space } from "./styles/schema.stylex.ts";
import { mergeStyleProps } from "./style.ts";
import type { StyledProps } from "./style.ts";
import type { Restyle } from "./styles/contracts.ts";
import type { StackOptions } from "./stack.types.ts";

export type { Gap } from "./stack.types.ts";

const styles = create({
  root: { display: "flex", minWidth: 0 },
  column: { flexDirection: "column" },
  row: { flexDirection: "row" },
  wrap: { flexWrap: "wrap" },
});

const gaps = create({
  0: { gap: 0 },
  1: { gap: space.s1 },
  2: { gap: space.s2 },
  3: { gap: space.s3 },
  4: { gap: space.s4 },
  6: { gap: space.s6 },
});

const aligns = create({
  start: { alignItems: "flex-start" },
  center: { alignItems: "center" },
  end: { alignItems: "flex-end" },
  stretch: { alignItems: "stretch" },
});

const justifies = create({
  start: { justifyContent: "flex-start" },
  center: { justifyContent: "center" },
  end: { justifyContent: "flex-end" },
  between: { justifyContent: "space-between" },
});

/** The props of {@linkcode Stack}: a `div`'s props and how it lays out its children. */
export type StackProps = StyledProps<ComponentProps<"div">, Restyle<"Stack">> & StackOptions;

/** Lays out its children in a column or a row, with an even gap between them. */
export function Stack({
  direction = "column",
  gap = 2,
  align,
  justify,
  wrap = false,
  className,
  style,
  xstyle,
  ...rest
}: StackProps): ReactElement {
  return (
    <div
      {...rest}
      {...mergeStyleProps(
        props(
          styles.root,
          styles[direction],
          gaps[gap],
          wrap && styles.wrap,
          align !== undefined && aligns[align],
          justify !== undefined && justifies[justify],
          xstyle,
        ),
        className,
        style,
      )}
    />
  );
}
