import { css, html } from "react-strict-dom";
import { sizes, space, textStyles, textTones, tokens } from "../ui/theme.ts";
import type { DiffLine } from "@nyte-ai/sdk/view";

const LINE_NUMBER = 36;

const SIGNS = { added: "+", removed: "\u2212", context: " " } as const;

/** One line of a diff: a hunk header, or a numbered line with its sign, tinted when added or removed. */
export function DiffLineView({ line }: { line: DiffLine }) {
  if (line.kind === "hunk") {
    return (
      <html.div style={[styles.line, styles.hunk]}>
        <html.div style={styles.number} />
        <html.span style={[textStyles.code, textTones.link, styles.code]}>{line.text}</html.span>
      </html.div>
    );
  }

  const tone = TONES[line.kind];

  return (
    <html.div style={[styles.line, fills[line.kind]]}>
      <html.span style={[textStyles.code, tone, styles.number, styles.numeral]}>
        {String(line.number)}
      </html.span>
      <html.span style={[textStyles.code, tone, styles.sign]}>{SIGNS[line.kind]}</html.span>
      <html.span style={[textStyles.code, styles.code]}>{line.text}</html.span>
    </html.div>
  );
}

const styles = css.create({
  line: { display: "flex", flexDirection: "row", alignItems: "flex-start" },
  hunk: {
    columnGap: space.control,
    paddingBlock: space.tight,
    backgroundColor: tokens.hunkHeader,
  },
  number: { width: LINE_NUMBER, flexShrink: 0 },
  numeral: { textAlign: "end", fontVariant: "tabular-nums" },
  sign: { width: sizes.textColumn - LINE_NUMBER, flexShrink: 0, textAlign: "center" },
  code: { flexGrow: 1, flexShrink: 1, minWidth: 0, whiteSpace: "pre-wrap", textAlign: "start" },
});

const fills = css.create({
  added: { backgroundColor: tokens.addedLine },
  removed: { backgroundColor: tokens.removedLine },
  context: {},
});

const TONES = {
  added: textTones.successInk,
  removed: textTones.errorInk,
  context: textTones.tertiaryLabel,
} as const;
