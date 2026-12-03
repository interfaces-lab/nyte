import type { ReactNode } from "react";
import { css, html } from "react-strict-dom";
import { layout } from "./theme.ts";

const FIELD_NOTE = layout.gutter + layout.target + layout.controlGap * 2;

export type Stop = "gutter" | "inset" | "column" | "answer" | "field";

export function Gutter({
  start = "gutter",
  end = "gutter",
  align = "stretch",
  children,
}: {
  start?: Stop;
  end?: Stop;
  align?: "stretch" | "start" | "center" | "end";
  children: ReactNode;
}) {
  return (
    <html.div style={[styles.gutter, starts[start], ends[end], alignments[align]]}>
      {children}
    </html.div>
  );
}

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
  gutter: { display: "flex", flexDirection: "column", alignSelf: "stretch", minWidth: 0 },
  bar: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "stretch",
    gap: layout.controlGap,
    paddingInline: layout.gutter,
    paddingBlock: layout.controlGap,
  },
});

const starts = css.create({
  gutter: { paddingInlineStart: layout.gutter },
  inset: { paddingInlineStart: layout.inset },
  column: { paddingInlineStart: layout.textColumn },
  answer: { paddingInlineStart: layout.answerInset },
  field: { paddingInlineStart: FIELD_NOTE },
});

const ends = css.create({
  gutter: { paddingInlineEnd: layout.gutter },
  inset: { paddingInlineEnd: layout.inset },
  column: { paddingInlineEnd: layout.textColumn },
  answer: { paddingInlineEnd: layout.answerInset },
  field: { paddingInlineEnd: layout.gutter },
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
