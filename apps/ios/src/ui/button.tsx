import { Pressable } from "react-native";
import { css, html } from "react-strict-dom";
import { SymbolView } from "expo-symbols";
import type { SFSymbol } from "expo-symbols";
import type { ButtonOptions, ButtonSize, ButtonTone, ButtonVariant } from "@nyte-ai/ui/button";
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
 * How big a button draws. `xl` fills the width at 50pt, as a screen's main action. `lg` hugs its
 * label at 44pt. `md` hugs a 15pt label at 44pt, for the actions inside a card. Its outline form
 * draws a ring so it reads against the card's fill.
 */
type Size = Extract<ButtonSize, "md" | "lg" | "xl">;

/**
 * A drawn action in the content layer, with NDS's `Button` props. It draws the `solid`, `outline`
 * and `ghost` variants, the `md`, `lg` and `xl` sizes and the `neutral` and `danger` tones. Bar
 * actions are toolbar items, and floating ones `GlassButton`.
 */
export function Button({
  children,
  icon,
  variant = "ghost",
  size = "md",
  tone = "neutral",
  loading = false,
  disabled = false,
  onClick,
}: Omit<ButtonOptions, "variant" | "size" | "tone"> & {
  /** The label. */
  readonly children: string;
  /** A symbol before the label. A loading button shows a loader in its place. */
  readonly icon?: SFSymbol;
  /**
   * `solid` for a main action, `outline` for a secondary one on a filled background, and `ghost`
   * for a quiet one with no fill. Defaults to `ghost`.
   */
  readonly variant?: Extract<ButtonVariant, "solid" | "outline" | "ghost">;
  /** `xl` fills the width at 50pt. `lg` and `md` hug the label at 44pt. Defaults to `md`. */
  readonly size?: Size;
  /** `danger` draws the label and icon in red, for a destructive action. Defaults to `neutral`. */
  readonly tone?: Extract<ButtonTone, "neutral" | "danger">;
  /** Runs on a tap. A disabled or loading button ignores taps. */
  readonly onClick: () => void;
}) {
  const theme = useTheme();
  const solid = variant === "solid";
  const ink = inkFor(solid, tone === "danger");

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={children}
      accessibilityState={{ disabled: disabled || loading, busy: loading }}
      disabled={disabled || loading}
      onPress={onClick}
      style={size === "xl" ? fill : hug}
    >
      {({ pressed }) => (
        <html.div
          style={[
            styles.button,
            heights[size],
            fills[variant],
            size === "md" && variant === "outline" && styles.ringed,
            pressed && styles.pressed,
            disabled && styles.disabled,
          ]}
        >
          {loading ? <Loader size={iconSizes.status} color={theme[ink]} /> : null}
          {!loading && icon !== undefined ? (
            <SymbolView name={icon} size={iconSizes.chip} tintColor={theme[ink]} />
          ) : null}
          <html.span style={[labelStyle(size, solid), textTones[ink], styles.label]}>
            {children}
          </html.span>
        </html.div>
      )}
    </Pressable>
  );
}

function inkFor(solid: boolean, danger: boolean) {
  if (danger) return "errorInk";

  return solid ? "inkOnStrong" : "label";
}

function labelStyle(size: Size, solid: boolean) {
  if (size !== "md") return textStyles.button;

  return solid ? textStyles.cardButtonStrong : textStyles.cardButton;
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
  xl: { minHeight: sizes.screenButton, paddingInline: space.gutter },
  lg: { minHeight: sizes.target },
  md: { minHeight: sizes.target },
});

const fills = css.create({
  solid: { backgroundColor: tokens.strongAction },
  outline: { backgroundColor: tokens.buttonFill },
  ghost: { backgroundColor: "transparent" },
});
