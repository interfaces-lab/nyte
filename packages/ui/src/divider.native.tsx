import type { ComponentProps, ReactElement } from "react";
import { css, html } from "react-strict-dom";

import { hairline, role } from "./tokens.native.ts";

const styles = css.create({
  line: {
    borderStyle: "none",
    height: hairline,
    margin: 0,
    alignSelf: "stretch",
    backgroundColor: role.strokeTertiary,
  },
});

/** The props of {@linkcode Divider}: an `html.hr`'s props, without children. */
export type DividerProps = Omit<ComponentProps<typeof html.hr>, "children">;

/** A horizontal line that separates two groups of content. */
export function Divider({ style, ...rest }: DividerProps): ReactElement {
  return <html.hr {...rest} style={[styles.line, style]} />;
}
