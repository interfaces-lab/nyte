import { Pressable } from "react-native";
import { css, html } from "react-strict-dom";
import { SymbolView } from "expo-symbols";
import type { SFSymbol } from "expo-symbols";
import { Loader } from "./loader.tsx";
import {
  iconSizes,
  opacities,
  radii,
  sizes,
  space,
  textStyles,
  textTones,
  tokens,
  useTheme,
} from "./theme.ts";

/**
 * How big a button draws. `large` fills the width at 50pt, as a screen's main action. `regular`
 * hugs its label at 44pt. `small` hugs a 15pt label at 44pt, for the actions inside a card; its
 * secondary form draws a ring so it reads against the card's fill.
 */
type ButtonSize = "large" | "regular" | "small";

/** A drawn action in the content layer. Bar actions are toolbar items, and floating ones `GlassButton`. */
export function Button({
  label,
  systemImage,
  variant = "primary",
  size = "large",
  fill: stretch = false,
  destructive = false,
  busy = false,
  disabled = false,
  onPress,
}: {
  label: string;
  systemImage?: SFSymbol;
  variant?: "primary" | "secondary" | "plain";
  size?: ButtonSize;
  fill?: boolean;
  destructive?: boolean;
  /** Shows a loader in place of the symbol and ignores presses, keeping the label. */
  busy?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  const theme = useTheme();
  const primary = variant === "primary";
  const ink = inkFor(primary, destructive);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: disabled || busy, busy }}
      disabled={disabled || busy}
      onPress={onPress}
      style={size === "large" || stretch ? fill : hug}
    >
      {({ pressed }) => (
        <html.div
          style={[
            styles.button,
            heights[size],
            fills[variant],
            size === "small" && variant === "secondary" && styles.ringed,
            pressed && styles.pressed,
            disabled && styles.disabled,
          ]}
        >
          {busy ? <Loader size={iconSizes.status} color={theme[ink]} /> : null}
          {!busy && systemImage !== undefined ? (
            <SymbolView name={systemImage} size={iconSizes.chip} tintColor={theme[ink]} />
          ) : null}
          <html.span style={[labelStyle(size, primary), textTones[ink], styles.label]}>
            {label}
          </html.span>
        </html.div>
      )}
    </Pressable>
  );
}

function inkFor(primary: boolean, destructive: boolean) {
  if (destructive) return "errorInk";

  return primary ? "inkOnStrong" : "label";
}

function labelStyle(size: ButtonSize, primary: boolean) {
  if (size !== "small") return textStyles.button;

  return primary ? textStyles.cardButtonStrong : textStyles.cardButton;
}

const fill = { alignSelf: "stretch" } as const;

const hug = { alignSelf: "flex-start" } as const;

const styles = css.create({
  button: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: space.control,
    paddingInline: space.sheet,
    borderRadius: radii.capsule,
    borderCurve: "continuous",
  },
  ringed: {
    backgroundColor: tokens.groupedCard,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: tokens.quietRule,
  },
  label: { textAlign: "center", lineClamp: 1 },
  pressed: { opacity: opacities.pressed },
  disabled: { opacity: opacities.disabled },
});

const heights = css.create({
  large: { minHeight: sizes.screenButton, paddingInline: space.gutter },
  regular: { minHeight: sizes.target },
  small: { minHeight: sizes.target },
});

const fills = css.create({
  primary: { backgroundColor: tokens.strongAction },
  secondary: { backgroundColor: tokens.buttonFill },
  plain: { backgroundColor: "transparent" },
});
