import { css, html } from "react-strict-dom";
import { SymbolView } from "expo-symbols";
import type { SFSymbol } from "expo-symbols";
import { Spinner } from "./spinner.tsx";
import { glyphs, layout, textStyles, textTones, useTheme } from "./theme.ts";

export type State = "working" | "retrying" | "needsYou" | "failed" | "finished" | "neutral";

export type GlyphTone =
  | State
  | "label"
  | "secondaryLabel"
  | "tertiaryLabel"
  | "link"
  | "errorInk"
  | "successInk";

export type GlyphSize = keyof typeof glyphs;

export function Glyph({
  name,
  size = "row",
  tone = "secondaryLabel",
}: {
  name: SFSymbol;
  size?: GlyphSize;
  tone?: GlyphTone;
}) {
  const theme = useTheme();

  return <SymbolView name={name} size={glyphs[size]} tintColor={theme[tone]} weight="semibold" />;
}

const stateSymbols = {
  needsYou: "hand.raised.fill",
  failed: "exclamationmark.circle.fill",
  finished: "checkmark.circle.fill",
  neutral: "bubble.left.fill",
} as const satisfies Record<Exclude<State, "working" | "retrying">, SFSymbol>;

export function StateGlyph({
  state,
  size = "row",
}: {
  state: State;
  size?: "chip" | "status" | "activity" | "row";
}) {
  const theme = useTheme();

  if (state === "working" || state === "retrying") {
    return <Spinner size={glyphs[size]} color={theme[state]} />;
  }

  return <SymbolView name={stateSymbols[state]} size={glyphs[size]} tintColor={theme[state]} />;
}

export function StateLabel({ state, label }: { state: State; label: string }) {
  return (
    <html.div style={styles.label}>
      <StateGlyph state={state} size="status" />
      <html.span style={[textStyles.content, textTones[state]]}>{label}</html.span>
    </html.div>
  );
}

const styles = css.create({
  label: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: layout.glyphLabelGap,
    minWidth: 0,
  },
});
