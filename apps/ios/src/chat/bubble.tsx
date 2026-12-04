import type { ReactNode } from "react";
import { css, html } from "react-strict-dom";
import { StatusGlyph } from "../ui/status-glyph.tsx";
import { tokens, space, radii, typeScale, textStyles, textTones } from "../ui/theme.ts";
import { transcript } from "./transcript-sizes.ts";

export function HumanBubble({ pending, children }: { pending: boolean; children: ReactNode }) {
  return <html.div style={[styles.human, pending && styles.pending]}>{children}</html.div>;
}

export function AssistantBlock({ children }: { children: ReactNode }) {
  return <html.div style={styles.assistant}>{children}</html.div>;
}

export function ErrorBlock({ title, detail }: { title: string; detail?: string }) {
  return (
    <html.div role="alert" style={styles.error}>
      <html.div style={styles.errorGlyph}>
        <StatusGlyph status="failed" size="status" />
      </html.div>
      <html.div style={styles.errorText}>
        <html.span style={[textStyles.content, textTones.errorInk]}>{title}</html.span>
        {detail === undefined ? null : <html.span style={textStyles.meta}>{detail}</html.span>}
      </html.div>
    </html.div>
  );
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
  assistant: {
    display: "flex",
    flexDirection: "column",
    alignSelf: "stretch",
    backgroundColor: tokens.opaqueCard,
    borderRadius: radii.bubble,
    borderCurve: "continuous",
    paddingBlock: space.slot,
    paddingInline: space.gutter,
  },
  error: {
    display: "flex",
    flexDirection: "row",
    alignItems: "flex-start",
    gap: space.control,
    backgroundColor: tokens.errorFill,
    borderRadius: radii.bubble,
    borderCurve: "continuous",
    paddingBlock: space.slot,
    paddingInline: space.gutter,
  },
  errorGlyph: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    height: typeScale.content.lineHeight,
  },
  errorText: {
    display: "flex",
    flexDirection: "column",
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 0,
    gap: space.tight,
  },
});
