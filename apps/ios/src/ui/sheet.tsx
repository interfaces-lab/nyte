import { css, html } from "react-strict-dom";
import { GlassButton } from "./glass-button.tsx";
import { layout, textStyles } from "./theme.ts";

const HEADER_TOP = 4;

const HEADER_BOTTOM = 12;

const TITLE_TOP = 6;

const TITLE_GAP = 2;

export function SheetHeader({
  title,
  subtitle,
  onClose,
  closeLabel = "Close",
  inline = false,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  closeLabel?: string;
  inline?: boolean;
}) {
  if (inline) {
    return (
      <html.div style={styles.inline}>
        <html.div style={styles.balance} />
        <html.h1 style={[textStyles.title, styles.text, styles.inlineTitle]}>{title}</html.h1>
        <GlassButton label={closeLabel} systemImage="xmark" iconOnly onPress={onClose} />
      </html.div>
    );
  }

  return (
    <html.div style={styles.header}>
      <html.div style={styles.titles}>
        <html.h1 style={[textStyles.sheetTitle, styles.text]}>{title}</html.h1>
        {subtitle === undefined ? null : (
          <html.p style={[textStyles.meta, styles.text]}>{subtitle}</html.p>
        )}
      </html.div>
      <GlassButton label={closeLabel} systemImage="xmark" iconOnly onPress={onClose} />
    </html.div>
  );
}

const styles = css.create({
  header: {
    display: "flex",
    flexDirection: "row",
    alignItems: "flex-start",
    gap: layout.slotGap,
    paddingTop: HEADER_TOP,
    paddingBottom: HEADER_BOTTOM,
    paddingInlineStart: layout.inset,
    paddingInlineEnd: layout.gutter,
  },
  titles: {
    display: "flex",
    flexDirection: "column",
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 0,
    paddingTop: TITLE_TOP,
    gap: TITLE_GAP,
  },
  text: { margin: 0, textAlign: "start" },
  inline: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    paddingBottom: HEADER_BOTTOM,
    paddingInline: layout.gutter,
  },
  balance: { width: layout.target, height: layout.target, flexShrink: 0 },
  inlineTitle: { flexGrow: 1, flexShrink: 1, minWidth: 0, textAlign: "center", lineClamp: 1 },
});
