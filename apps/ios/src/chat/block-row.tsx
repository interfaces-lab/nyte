import type { ReactNode } from "react";
import { css, html } from "react-strict-dom";
import { opacities, sizes, space, tokens } from "../ui/theme.ts";

export function BlockRow({
  mark,
  children,
  trailing,
  ruled = false,
  pressed,
}: {
  mark: ReactNode;
  children: ReactNode;
  trailing: ReactNode;
  ruled?: boolean;
  pressed: boolean;
}) {
  return (
    <html.div style={[styles.row, pressed && styles.pressed]}>
      <html.div style={styles.mark}>{mark}</html.div>
      <html.div style={styles.text}>{children}</html.div>
      {trailing}
      {ruled ? <BlockRule /> : null}
    </html.div>
  );
}

export function BlockRule() {
  return <html.div aria-hidden style={styles.rule} />;
}

const styles = css.create({
  row: {
    position: "relative",
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: space.slot,
    minHeight: sizes.target,
    paddingBlock: space.tight,
    paddingInline: space.slot,
  },
  pressed: { opacity: opacities.pressed },
  mark: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    width: sizes.glyphSlot,
  },
  text: { display: "flex", flexDirection: "column", flexGrow: 1, flexShrink: 1, minWidth: 0 },
  rule: {
    position: "absolute",
    bottom: 0,
    insetInlineStart: space.slot + sizes.glyphSlot + space.slot,
    insetInlineEnd: 0,
    height: sizes.hairline,
    backgroundColor: tokens.divider,
  },
});
