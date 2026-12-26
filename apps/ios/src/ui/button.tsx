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

type Size = Extract<ButtonSize, "md" | "lg" | "xl">;

export function Button({
  children,
  icon,
  variant = "ghost",
  size = "md",
  tone = "neutral",
  well,
  loading = false,
  disabled = false,
  onClick,
}: Omit<ButtonOptions, "variant" | "size" | "tone"> & {
  readonly children: string;
  readonly icon?: SFSymbol;
  readonly variant?: Extract<ButtonVariant, "solid" | "outline" | "ghost">;
  readonly size?: Size;
  readonly tone?: Extract<ButtonTone, "neutral" | "danger">;
  readonly well?: "card" | "block";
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
            size === "md" && variant === "outline" && well === undefined && styles.ringed,
            well !== undefined && wells[well],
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

  return solid ? "inkOnAccent" : "label";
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

const wells = css.create({
  card: { backgroundColor: tokens.groupedCard },
  block: { backgroundColor: tokens.opaqueCard },
});

const fills = css.create({
  solid: { backgroundColor: tokens.accent },
  outline: { backgroundColor: tokens.buttonFill },
  ghost: { backgroundColor: "transparent" },
});
