import type { ReactNode } from "react";
import { css, html } from "react-strict-dom";
import { tokens, space, radii } from "../ui/theme.ts";
import { transcript } from "./transcript-sizes.ts";

/** The person's message bubble; faded while the message waits to land. */
export function HumanBubble({ pending, children }: { pending: boolean; children: ReactNode }) {
  return <html.div style={[styles.human, pending && styles.pending]}>{children}</html.div>;
}

const styles = css.create({
  human: {
    display: "flex",
    flexDirection: "column",
    gap: space.control,
    backgroundColor: tokens.humanBubble,
    borderRadius: radii.bubble,
    borderCurve: "continuous",
    paddingBlock: transcript.bubbleBlock,
    paddingInline: space.gutter,
  },
  pending: { opacity: transcript.pendingOpacity },
});
