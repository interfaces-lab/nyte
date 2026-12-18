import type { ComponentProps, ReactElement } from "react";
import { css, html } from "react-strict-dom";

import type { StackOptions } from "./stack.types.ts";
import { space } from "./tokens.native.ts";

export type { Gap } from "./stack.types.ts";

const styles = css.create({
  root: { display: "flex", minWidth: 0 },
  column: { flexDirection: "column" },
  row: { flexDirection: "row" },
  wrap: { flexWrap: "wrap" },
});

const gaps = css.create({
  0: { gap: 0 },
  1: { gap: space.s1 },
  2: { gap: space.s2 },
  3: { gap: space.s3 },
  4: { gap: space.s4 },
  6: { gap: space.s6 },
});

const aligns = css.create({
  start: { alignItems: "flex-start" },
  center: { alignItems: "center" },
  end: { alignItems: "flex-end" },
  stretch: { alignItems: "stretch" },
});

const justifies = css.create({
  start: { justifyContent: "flex-start" },
  center: { justifyContent: "center" },
  end: { justifyContent: "flex-end" },
  between: { justifyContent: "space-between" },
});

/** The props of {@linkcode Stack}: an `html.div`'s props and how it lays out its children. */
export type StackProps = ComponentProps<typeof html.div> & StackOptions;

/** Lays out its children in a column or a row, with an even gap between them. */
export function Stack({
  direction = "column",
  gap = 2,
  align,
  justify,
  wrap = false,
  style,
  ...rest
}: StackProps): ReactElement {
  return (
    <html.div
      {...rest}
      style={[
        styles.root,
        styles[direction],
        gaps[gap],
        wrap && styles.wrap,
        align !== undefined && aligns[align],
        justify !== undefined && justifies[justify],
        style,
      ]}
    />
  );
}
