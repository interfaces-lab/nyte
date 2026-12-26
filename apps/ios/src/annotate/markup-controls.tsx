import { Pressable, ScrollView, TextInput } from "react-native";
import { css, html } from "react-strict-dom";
import type { PointMark } from "../media/staged-photos.ts";
import { Button } from "../ui/button.tsx";
import { Bar, Inset } from "../ui/layout.tsx";
import { Loader } from "../ui/loader.tsx";
import {
  markupInks,
  tokens,
  useTheme,
  space,
  sizes,
  iconSizes,
  radii,
  opacities,
  typeScale,
  textStyles,
  textTones,
} from "../ui/theme.ts";
import type { MarkupInk } from "../ui/theme.ts";
import { PointNumber } from "./markup-marker.tsx";
import type { MarkupAction } from "./markup-model.ts";
import { Text } from "@nyte-ai/ui/text";

const INKS = [
  { ink: "red", label: "Red" },
  { ink: "yellow", label: "Yellow" },
  { ink: "green", label: "Green" },
  { ink: "blue", label: "Blue" },
  { ink: "white", label: "White" },
] as const satisfies readonly { ink: MarkupInk; label: string }[];

const RING = 2;

const CHOSEN_TINT = 0.15;

export function InkSwatches({
  ink,
  disabled,
  onChoose,
}: {
  ink: MarkupInk;
  disabled: boolean;
  onChoose: (ink: MarkupInk) => void;
}) {
  return (
    <Bar>
      {INKS.map((swatch) => (
        <Pressable
          key={swatch.ink}
          accessibilityRole="button"
          accessibilityLabel={`${swatch.label} ink`}
          accessibilityState={{ selected: ink === swatch.ink, disabled }}
          disabled={disabled}
          onPress={() => onChoose(swatch.ink)}
        >
          <html.div style={[styles.swatch, ink === swatch.ink && styles.ringed]}>
            <html.div style={[styles.dot, styles.fill(markupInks[swatch.ink])]} />
          </html.div>
        </Pressable>
      ))}
    </Bar>
  );
}

export function PointChips({
  points,
  selected,
  disabled,
  onAdd,
  dispatch,
}: {
  points: readonly PointMark[];
  selected: number | undefined;
  disabled: boolean;
  onAdd: () => void;
  dispatch: (action: MarkupAction) => void;
}) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
    >
      <Bar>
        <Button icon="plus" variant="outline" size="lg" disabled={disabled} onClick={onAdd}>
          Add Point
        </Button>
        {points.map((point) => (
          <Pressable
            key={point.number}
            accessibilityRole="button"
            accessibilityLabel={`Point ${String(point.number)}${point.comment === "" ? "" : `, ${point.comment}`}`}
            accessibilityState={{ selected: point.number === selected, disabled }}
            disabled={disabled}
            onPress={() => dispatch({ kind: "select", number: point.number })}
          >
            {({ pressed }) => (
              <html.div
                style={[
                  styles.chip,
                  point.number === selected && styles.chosen,
                  pressed && styles.pressed,
                ]}
              >
                {point.number === selected ? <html.div style={styles.tint} /> : null}
                <html.div style={styles.badge}>
                  <PointNumber number={point.number} />
                </html.div>
                <html.span style={[textStyles.cardButton, textTones.label]}>
                  {`Point ${String(point.number)}`}
                </html.span>
              </html.div>
            )}
          </Pressable>
        ))}
      </Bar>
    </ScrollView>
  );
}

export function CommentField({
  point,
  disabled,
  dispatch,
}: {
  point: PointMark;
  disabled: boolean;
  dispatch: (action: MarkupAction) => void;
}) {
  const theme = useTheme();

  return (
    <Inset>
      <html.div style={styles.field}>
        <TextInput
          key={point.number}
          editable={!disabled}
          accessibilityLabel={`Comment for point ${String(point.number)}`}
          value={point.comment}
          onChangeText={(comment) => dispatch({ kind: "comment", number: point.number, comment })}
          placeholder="What should change here?"
          placeholderTextColor={theme.secondaryLabel}
          selectionColor={theme.accent}
          keyboardAppearance="dark"
          returnKeyType="done"
          onSubmitEditing={() => dispatch({ kind: "select", number: undefined })}
          style={[field.input, { color: theme.label }]}
        />
      </html.div>
    </Inset>
  );
}

export function MarkupHint({ saving, error }: { saving: boolean; error: string | undefined }) {
  const theme = useTheme();

  if (error !== undefined) {
    return (
      <Inset>
        <Text size="base" tone="danger" tabular role="alert" style={styles.line}>
          {error}
        </Text>
      </Inset>
    );
  }

  return (
    <Inset>
      <html.div style={styles.status}>
        {saving ? <Loader size={iconSizes.status} color={theme.secondaryLabel} /> : null}
        <Text size="base" tone="secondary" tabular style={styles.line}>
          {saving
            ? "Saving markup…"
            : "Draw on the photo, or add a point and say what should change."}
        </Text>
      </html.div>
    </Inset>
  );
}

const field = {
  input: {
    fontSize: typeScale.content.fontSize,
    paddingVertical: space.control,
    paddingHorizontal: sizes.chipPadding,
  },
} as const;

const styles = css.create({
  swatch: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    width: sizes.target,
    height: sizes.target,
    borderRadius: radii.capsule,
    borderWidth: RING,
    borderStyle: "solid",
    borderColor: "transparent",
  },
  ringed: { borderColor: tokens.inkOnSolid },
  dot: { width: sizes.glyphSlot, height: sizes.glyphSlot, borderRadius: radii.capsule },
  fill: (color: string) => ({ backgroundColor: color }),
  chip: {
    display: "flex",
    flexDirection: "row",
    position: "relative",
    alignItems: "center",
    gap: space.control,
    minHeight: sizes.target,
    paddingInline: sizes.chipPadding,
    borderRadius: radii.capsule,
    borderWidth: RING,
    borderStyle: "solid",
    borderColor: "transparent",
    backgroundColor: tokens.buttonFill,
    overflow: "hidden",
  },
  chosen: { borderColor: tokens.accent, backgroundColor: "transparent" },
  tint: {
    position: "absolute",
    inset: 0,
    backgroundColor: tokens.accent,
    opacity: CHOSEN_TINT,
  },
  pressed: { opacity: opacities.pressed },
  badge: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    width: iconSizes.row,
    height: iconSizes.row,
    borderRadius: radii.capsule,
    backgroundColor: markupInks.red,
  },
  field: {
    display: "flex",
    flexDirection: "column",
    justifyContent: "center",
    minHeight: sizes.target,
    borderRadius: radii.capsule,
    backgroundColor: tokens.buttonFill,
  },
  status: { display: "flex", flexDirection: "row", alignItems: "center", gap: space.control },
  line: { margin: 0, textAlign: "start" },
});
