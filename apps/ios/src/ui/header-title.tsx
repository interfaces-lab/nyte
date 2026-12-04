import { css, html } from "react-strict-dom";
import { StatusGlyph } from "./status-glyph.tsx";
import type { RunState } from "./status-glyph.tsx";
import { sizes, space, textStyles } from "./theme.ts";

/**
 * A title for `Stack.Toolbar.View`, with an optional run-state glyph. It is React Native text, so
 * the bar can size its glass from the first layout; the bar draws the glass, never this.
 */
export function HeaderTitle({ title, status }: { title: string; status?: RunState }) {
  return (
    <html.div style={[styles.title, status === undefined ? styles.even : styles.leading]}>
      {status === undefined ? null : <StatusGlyph status={status} size="chip" />}
      <html.span style={[textStyles.title, styles.text]}>{title}</html.span>
    </html.div>
  );
}

const styles = css.create({
  title: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: space.control,
    minHeight: sizes.target,
    minWidth: 0,
    maxWidth: sizes.chipMaxWidth,
  },
  leading: { paddingInlineStart: sizes.chipPadding, paddingInlineEnd: space.gutter },
  even: { paddingInline: space.gutter },
  text: { flexShrink: 1, minWidth: 0, lineClamp: 1, textAlign: "start" },
});
