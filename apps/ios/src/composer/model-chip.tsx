import { Pressable, useWindowDimensions } from "react-native";
import { css, html } from "react-strict-dom";
import { Glyph } from "../ui/glyph.tsx";
import { ACCESSIBILITY_FONT_SCALE } from "../ui/row.tsx";
import { opacities, sizes, space, textStyles, textTones, tokens } from "../ui/theme.ts";
import type { ModelChipLabel } from "./remote-models.ts";

const RULE = { width: 1, height: 14 } as const;

/**
 * The composer's model control on its controls line: the model's name and, for a model that thinks
 * at more than one level or runs with a switch on, how. A tap opens the model sheet, which sets them.
 */
export function ModelChip({
  label,
  onPress,
}: {
  /** What the chip says, or undefined while the server's models load. */
  label: ModelChipLabel | undefined;
  onPress: () => void;
}) {
  const name = label?.name ?? "Model";
  const level = label?.detail;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={level === undefined ? `Model, ${name}` : `Model, ${name}, ${level}`}
      accessibilityHint="Chooses the model and how hard it thinks"
      onPress={onPress}
      style={chip.target}
    >
      {({ pressed }) => (
        <html.div style={[styles.chip, pressed && styles.pressed]}>
          <html.span style={[textStyles.cardButton, textTones.label, styles.name]}>
            {name}
          </html.span>
          {level === undefined ? null : (
            <html.span style={[textStyles.cardButton, textTones.secondaryLabel, styles.level]}>
              {level}
            </html.span>
          )}
          <Glyph name="chevron.down" size="chevron" tone="tertiaryLabel" />
        </html.div>
      )}
    </Pressable>
  );
}

/** The hairline that parts two chips on the composer's controls line. */
export function ChipRule() {
  const largeText = useWindowDimensions().fontScale >= ACCESSIBILITY_FONT_SCALE;

  if (largeText) return null;

  return <html.div aria-hidden style={styles.rule} />;
}

const chip = { target: { flexShrink: 1, minWidth: 0 } } as const;

const styles = css.create({
  chip: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: space.glyphLabel,
    minHeight: sizes.target,
  },
  name: { flexShrink: 1, minWidth: 0, lineClamp: 1, textAlign: "start" },
  level: { flexShrink: 0, lineClamp: 1, fontWeight: 400 },
  rule: {
    flexShrink: 0,
    width: RULE.width,
    height: RULE.height,
    backgroundColor: tokens.divider,
  },
  pressed: { opacity: opacities.pressed },
});
