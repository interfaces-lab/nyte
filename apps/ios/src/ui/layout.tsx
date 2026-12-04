import type { ReactNode } from "react";
import { css, html } from "react-strict-dom";
import { sizes, space } from "./theme.ts";

/** Where content stops short of a screen edge: the screen gutter, a sheet's inset or the text column. */
type InsetStop = "screen" | "sheet" | "text";

/** The one way content meets the screen's sides. A feature never writes its own edge inset. */
export function Inset({
  start = "screen",
  end = "screen",
  align = "stretch",
  children,
}: {
  start?: InsetStop;
  end?: InsetStop;
  align?: "stretch" | "start" | "center" | "end";
  children: ReactNode;
}) {
  return (
    <html.div style={[styles.inset, starts[start], ends[end], alignments[align]]}>
      {children}
    </html.div>
  );
}

/** A horizontal run of controls at the screen gutter. */
export function Bar({
  justify = "start",
  align = "center",
  children,
}: {
  justify?: "start" | "between" | "end";
  align?: "center" | "end";
  children: ReactNode;
}) {
  return (
    <html.div style={[styles.bar, justifications[justify], alignments[align]]}>{children}</html.div>
  );
}

const styles = css.create({
  inset: { display: "flex", flexDirection: "column", alignSelf: "stretch", minWidth: 0 },
  bar: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "stretch",
    gap: space.control,
    paddingInline: space.gutter,
    paddingBlock: space.control,
  },
});

const starts = css.create({
  screen: { paddingInlineStart: space.gutter },
  sheet: { paddingInlineStart: space.sheet },
  text: { paddingInlineStart: sizes.textColumn },
});

const ends = css.create({
  screen: { paddingInlineEnd: space.gutter },
  sheet: { paddingInlineEnd: space.sheet },
  text: { paddingInlineEnd: sizes.textColumn },
});

const alignments = css.create({
  stretch: { alignItems: "stretch" },
  start: { alignItems: "flex-start" },
  center: { alignItems: "center" },
  end: { alignItems: "flex-end" },
});

const justifications = css.create({
  start: { justifyContent: "flex-start" },
  between: { justifyContent: "space-between" },
  end: { justifyContent: "flex-end" },
});
