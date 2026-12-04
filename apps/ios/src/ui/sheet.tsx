import { css, html } from "react-strict-dom";
import { GlassButton } from "./glass-button.tsx";
import { space, textStyles } from "./theme.ts";

const HEADER_TOP = 4;

const HEADER_BOTTOM = 12;

const TITLE_TOP = 6;

const TITLE_GAP = 2;

/**
 * Temporary: a drawn sheet title with a glass close button. Sheets become form-sheet routes with a
 * native title and the system close button; delete this once the last sheet has moved.
 */
export function SheetHeader({
  title,
  subtitle,
  onClose,
  closeLabel = "Close",
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  closeLabel?: string;
}) {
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
    gap: space.slot,
    paddingTop: HEADER_TOP,
    paddingBottom: HEADER_BOTTOM,
    paddingInlineStart: space.sheet,
    paddingInlineEnd: space.gutter,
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
});
