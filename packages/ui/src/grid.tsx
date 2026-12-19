import { create, props } from "@stylexjs/stylex";
import type { ComponentProps, ReactElement } from "react";

import { space } from "./styles/schema.stylex.ts";
import type { Gap } from "./stack.tsx";
import { mergeStyleProps } from "./style.ts";
import type { StyledProps } from "./style.ts";
import type { Restyle } from "./styles/contracts.ts";

const GAPS: Readonly<Record<Gap, string>> = {
  0: "0px",
  1: space.s1,
  2: space.s2,
  3: space.s3,
  4: space.s4,
  6: space.s6,
};

const styles = create({
  root: { display: "grid", minWidth: 0 },
  layout: (gap: string, columns: string) => ({ gap, gridTemplateColumns: columns }),
});

/** The props of {@linkcode Grid}: a `div`'s props and how it sizes its columns. */
export type GridProps = StyledProps<ComponentProps<"div">, Restyle<"Grid">> & {
  /** How many columns to show. `"auto"`, the default, fits as many as `minWidth` allows. */
  readonly columns?: number | "auto";
  /** The narrowest a column can be, in pixels or as a CSS length. Defaults to 160. */
  readonly minWidth?: number | string;
  /** The space between rows and columns, in steps of the space scale. Defaults to 2. */
  readonly gap?: Gap;
};

/** Lays out its children in equal columns that fold onto more rows as the grid narrows. */
export function Grid({
  columns = "auto",
  minWidth = 160,
  gap = 2,
  className,
  style,
  xstyle,
  ...rest
}: GridProps): ReactElement {
  const min = typeof minWidth === "number" ? `${String(minWidth)}px` : minWidth;

  const track =
    columns === "auto"
      ? `min(${min}, 100%)`
      : `min(100%, max(${min}, calc((100% - ${String(columns - 1)} * ${GAPS[gap]}) / ${String(columns)})))`;

  return (
    <div
      {...rest}
      {...mergeStyleProps(
        props(
          styles.root,
          styles.layout(GAPS[gap], `repeat(auto-fill, minmax(${track}, 1fr))`),
          xstyle,
        ),
        className,
        style,
      )}
    />
  );
}
