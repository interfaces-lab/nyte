import type { ReactNode } from "react";
import { css, html } from "react-strict-dom";
import { Inset } from "../ui/layout.tsx";
import { tokens, space, sizes } from "../ui/theme.ts";
import { rowHeights } from "../ui/row.tsx";
import { Text } from "@nyte-ai/ui/text";

export function Marker({ children }: { children: ReactNode }) {
  return (
    <Inset start="composer" end="composer">
      <html.div style={styles.marker}>
        <html.div style={styles.line} />
        <Text size="base" tone="secondary" tabular style={styles.text}>
          {children}
        </Text>
        <html.div style={styles.line} />
      </html.div>
    </Inset>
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
    height: sizes.hairline,
    backgroundColor: tokens.divider,
  },
  text: { margin: 0, flexShrink: 1, textAlign: "center" },
});
