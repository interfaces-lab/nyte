import type { ReactNode } from "react";
import { css, html } from "react-strict-dom";
import { Gutter } from "../ui/layout.tsx";
import { layout, rowHeights, space, textStyles, tokens } from "../ui/theme.ts";

export function Marker({ children }: { children: ReactNode }) {
  return (
    <Gutter start="inset" end="inset">
      <html.div style={styles.marker}>
        <html.div style={styles.line} />
        <html.p style={[textStyles.meta, styles.text]}>{children}</html.p>
        <html.div style={styles.line} />
      </html.div>
    </Gutter>
  );
}

const styles = css.create({
  marker: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: space.slot,
    minHeight: rowHeights.compact,
  },
  line: {
    flexGrow: 1,
    flexBasis: 0,
    height: layout.hairline,
    backgroundColor: tokens.divider,
  },
  text: { margin: 0, flexShrink: 1, textAlign: "center" },
});
