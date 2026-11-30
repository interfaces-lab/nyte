import type { ReactNode } from "react";
import { css, html } from "react-strict-dom";
import { radii, spacing, tokens } from "../ui/theme.ts";

export function Bubble({
  children,
  variant,
}: {
  children: ReactNode;
  variant: "incoming" | "outgoing";
}) {
  return (
    <html.div style={[styles.bubble, variant === "outgoing" ? styles.outgoing : styles.incoming]}>
      {children}
    </html.div>
  );
}

const styles = css.create({
  bubble: {
    display: "flex",
    flexDirection: "column",
    gap: spacing.sm,
  },
  outgoing: {
    backgroundColor: tokens.outgoingBubble,
    borderRadius: radii.bubble,
    borderBottomRightRadius: 7,
    paddingInline: 14,
    paddingBlock: 10,
  },
  incoming: { paddingInline: 0, paddingBlock: spacing.xs },
});
