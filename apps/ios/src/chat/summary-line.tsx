import { useState } from "react";
import { Pressable } from "react-native";
import { css, html } from "react-strict-dom";
import { Glyph } from "../ui/glyph.tsx";
import { Inset } from "../ui/layout.tsx";
import { opacities, space, textStyles, textTones } from "../ui/theme.ts";
import { Markdown } from "./markdown.tsx";
import { lineHitSlop, transcript } from "./transcript-sizes.ts";

/** The summary a compaction wrote of the context before it, folded to one muted line that opens to the text. */
export function SummaryLine({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false);

  return (
    <Inset start="composer" end="composer">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Earlier context summarized"
        accessibilityState={{ expanded }}
        hitSlop={lineHitSlop}
        onPress={() => setExpanded(!expanded)}
      >
        {({ pressed }) => (
          <html.div style={[styles.line, pressed && styles.pressed]}>
            <html.span style={[textStyles.content, textTones.secondaryLabel]}>
              Earlier context summarized
            </html.span>
            <Glyph
              name={expanded ? "chevron.up" : "chevron.down"}
              size="chevron"
              tone="tertiaryLabel"
            />
          </html.div>
        )}
      </Pressable>
      {expanded ? <Markdown text={text} ink="secondaryLabel" /> : null}
    </Inset>
  );
}

const styles = css.create({
  line: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: space.glyphLabel,
    minHeight: transcript.line,
    paddingBlock: space.tight,
  },
  pressed: { opacity: opacities.pressed },
});
