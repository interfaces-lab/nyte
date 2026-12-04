import type { ReactNode } from "react";
import { css, html } from "react-strict-dom";
import { Glyph } from "./glyph.tsx";
import { Checkmark, Row, rowHeights } from "./row.tsx";
import type { RowProps, RowTarget } from "./row.tsx";
import { radii, sizes, space, textStyles, textTones, tokens } from "./theme.ts";

const HEADER_TOP = 6;

/**
 * Temporary: a drawn grouped card of rows, left from before Settings moved to SwiftUI. Delete it
 * when the connection form, the review screen and the model picker are SwiftUI `Form`s.
 */
export function SettingsGroup({
  header,
  footer,
  error,
  children,
}: {
  header?: string;
  footer?: string;
  error?: string;
  children: ReactNode;
}) {
  return (
    <html.div style={styles.section}>
      {header === undefined ? null : (
        <html.div style={styles.header}>
          <html.span style={[textStyles.meta, styles.start]}>{header}</html.span>
        </html.div>
      )}
      <html.div style={styles.card}>{children}</html.div>
      {error === undefined ? null : (
        <html.div style={[styles.footer, styles.error]} role="alert">
          <Glyph name="exclamationmark.circle.fill" size="chip" tone="errorInk" />
          <html.span style={[textStyles.meta, textTones.errorInk, styles.start]}>{error}</html.span>
        </html.div>
      )}
      {footer === undefined ? null : (
        <html.div style={styles.footer}>
          <html.span style={[textStyles.meta, styles.start]}>{footer}</html.span>
        </html.div>
      )}
    </html.div>
  );
}

/** Temporary: one choice in a drawn picker list, until the model picker is a SwiftUI `Picker`. */
export function PickerRow({
  title,
  caption,
  selected,
  ...row
}: Omit<RowProps, "title" | "subtitle" | "meta" | "trailing" | "height" | "lane"> &
  RowTarget & { title: string; caption?: string; selected: boolean }) {
  return (
    <Row
      {...row}
      lane="plain"
      height="double"
      title={title}
      subtitle={caption}
      trailing={<Checkmark checked={selected} />}
    />
  );
}

/** Temporary: a labelled field in a drawn form, until the connection form is a SwiftUI `Form`. */
export function FormField({
  label,
  last = false,
  children,
}: {
  label: string;
  last?: boolean;
  children: ReactNode;
}) {
  return (
    <html.div style={styles.field}>
      <html.div style={[styles.fieldBody, !last && styles.hairline]}>
        <html.span style={[textStyles.meta, styles.start]}>{label}</html.span>
        {children}
      </html.div>
    </html.div>
  );
}

const styles = css.create({
  section: {
    display: "flex",
    flexDirection: "column",
    alignSelf: "stretch",
    gap: space.control,
    paddingTop: space.control,
    paddingBottom: space.gutter,
    paddingInline: space.gutter,
  },
  header: { paddingTop: HEADER_TOP, paddingInline: space.gutter },
  footer: { paddingInline: space.gutter },
  error: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: space.glyphLabel,
  },
  start: { textAlign: "start" },
  card: {
    display: "flex",
    flexDirection: "column",
    backgroundColor: tokens.groupedCard,
    borderRadius: radii.group,
    borderCurve: "continuous",
    overflow: "hidden",
  },
  field: { display: "flex", flexDirection: "column", paddingInlineStart: space.gutter },
  fieldBody: {
    display: "flex",
    flexDirection: "column",
    justifyContent: "center",
    minHeight: rowHeights.double,
    paddingBlock: space.control,
    paddingInlineEnd: space.gutter,
  },
  hairline: {
    borderBottomWidth: sizes.hairline,
    borderBottomStyle: "solid",
    borderBottomColor: tokens.divider,
  },
});
