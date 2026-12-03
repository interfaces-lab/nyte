import { css, html } from "react-strict-dom";
import { GlassSurface } from "./glass.tsx";
import { StateGlyph } from "./glyph.tsx";
import type { State } from "./glyph.tsx";
import { layout, textStyles, themes } from "./theme.ts";
import type { ColorScheme } from "./theme.ts";

export function TitleChip({
  title,
  state,
  glass = false,
  scheme,
}: {
  title: string;
  state?: State;
  glass?: boolean;
  scheme?: ColorScheme;
}) {
  const content = (
    <html.div style={[styles.chip, state === undefined ? styles.even : styles.leading]}>
      {state === undefined ? null : <StateGlyph state={state} size="chip" />}
      <html.span
        style={[textStyles.title, scheme === undefined ? null : schemeInks[scheme], styles.title]}
      >
        {title}
      </html.span>
    </html.div>
  );

  return glass ? <GlassSurface scheme={scheme}>{content}</GlassSurface> : content;
}

const schemeInks = css.create({
  light: { color: themes.light.label },
  dark: { color: themes.dark.label },
});

const styles = css.create({
  chip: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: layout.controlGap,
    minHeight: layout.target,
    minWidth: 0,
  },
  leading: {
    maxWidth: layout.chipMaxWidth,
    paddingInlineStart: layout.chipStart,
    paddingInlineEnd: layout.chipEnd,
  },
  even: { maxWidth: layout.chipMaxWidth, paddingInline: layout.chipEnd },
  title: { flexShrink: 1, minWidth: 0, lineClamp: 1, textAlign: "start" },
});
