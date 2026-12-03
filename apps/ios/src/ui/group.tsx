import type { ReactNode } from "react";
import { css, html } from "react-strict-dom";
import { Glyph } from "./glyph.tsx";
import { Accessory, Lane, Row } from "./row.tsx";
import type { RowAction, RowProps } from "./row.tsx";
import { lanes, layout, radii, rowHeights, textStyles, textTones, tokens } from "./theme.ts";

const HEADER_TOP = 6;

export function SettingsGroup({
  header,
  footer,
  error,
  lane = "plain",
  children,
}: {
  header?: string;
  footer?: string;
  error?: string;
  lane?: "plain" | "list";
  children: ReactNode;
}) {
  return (
    <html.div style={styles.section}>
      {header === undefined ? null : (
        <html.div style={styles.header}>
          <html.span style={[textStyles.meta, styles.start]}>{header}</html.span>
        </html.div>
      )}
      <html.div style={styles.card}>
        <Lane kind={lane}>{children}</Lane>
      </html.div>
      {error === undefined ? null : (
        <html.div style={[styles.footer, styles.error]} role="alert">
          <Glyph name="exclamationmark.circle.fill" size="chip" tone="failed" />
          <html.span style={[textStyles.meta, textTones.error, styles.start]}>{error}</html.span>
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

export type SettingsAccessory = "push" | "menu";

export function SettingsRow({
  label,
  value,
  accessory,
  ...row
}: Omit<RowProps, "title" | "subtitle" | "meta" | "metaAlign" | "accessory"> &
  RowAction & { label: string; value?: string; accessory?: SettingsAccessory }) {
  return (
    <Row
      {...row}
      title={label}
      meta={
        value === undefined ? undefined : (
          <html.span style={[textStyles.content, textTones.secondary, styles.value]}>
            {value}
          </html.span>
        )
      }
      accessory={accessory === undefined ? undefined : <Accessory kind={accessory} />}
    />
  );
}

export function PickerRow({
  title,
  caption,
  selected,
  ...row
}: Omit<RowProps, "title" | "subtitle" | "meta" | "metaAlign" | "accessory" | "height"> &
  RowAction & { title: string; caption?: string; selected: boolean }) {
  return (
    <Row
      {...row}
      height="double"
      title={title}
      subtitle={caption}
      accessory={<Accessory kind={selected ? "checked" : "unchecked"} />}
    />
  );
}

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
    gap: layout.controlGap,
    paddingTop: layout.controlGap,
    paddingBottom: layout.gutter,
    paddingInline: layout.gutter,
  },
  header: { paddingTop: HEADER_TOP, paddingInline: lanes.plain.inset },
  footer: { paddingInline: lanes.plain.inset },
  error: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: layout.glyphLabelGap,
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
  value: { flexShrink: 1, textAlign: "end", lineClamp: 1 },
  field: { display: "flex", flexDirection: "column", paddingInlineStart: lanes.plain.inset },
  fieldBody: {
    display: "flex",
    flexDirection: "column",
    justifyContent: "center",
    minHeight: rowHeights.double,
    paddingBlock: layout.controlGap,
    paddingInlineEnd: lanes.plain.inset,
  },
  hairline: {
    borderBottomWidth: layout.hairline,
    borderBottomStyle: "solid",
    borderBottomColor: tokens.divider,
  },
});
