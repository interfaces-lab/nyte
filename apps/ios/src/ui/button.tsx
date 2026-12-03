import { Pressable } from "react-native";
import { css, html } from "react-strict-dom";
import { SymbolView } from "expo-symbols";
import type { SFSymbol } from "expo-symbols";
import { Loader } from "./loader.tsx";
import {
  glyphs,
  layout,
  radii,
  space,
  states,
  textStyles,
  textTones,
  themes,
  tokens,
  useTheme,
} from "./theme.ts";

export type ButtonVariant = "strong" | "secondary" | "plain";

export interface ButtonProps {
  label: string;
  systemImage?: SFSymbol;
  variant?: ButtonVariant;
  size?: "screen" | "compact" | "card";
  fit?: boolean;
  destructive?: boolean;
  disabled?: boolean;
  busy?: boolean;
  scheme?: "dark";
  onPress: () => void;
}

export function Button(props: ButtonProps) {
  const system = useTheme();
  const dark = props.scheme === "dark";
  const theme = dark ? themes.dark : system;
  const variant = props.variant ?? "strong";
  const size = props.size ?? "screen";
  const busy = props.busy === true;
  const unavailable = props.disabled === true || busy;
  const strong = variant === "strong";
  const fit = props.fit === true;
  const ink = props.destructive === true ? "errorInk" : strong ? "inkOnStrong" : "label";

  function draw(pressed: boolean) {
    return (
      <html.div
        style={[
          styles.button,
          sizes[size],
          fills[size === "card" && variant === "secondary" ? "ringed" : variant],
          dark && darkFills[variant],
          fit && (strong ? fits.strong : fits.other),
          pressed && styles.pressed,
          props.disabled === true && styles.disabled,
        ]}
      >
        {busy ? (
          <Loader size={glyphs.status} color={theme[ink]} />
        ) : props.systemImage === undefined ? null : (
          <SymbolView name={props.systemImage} size={glyphs.chip} tintColor={theme[ink]} />
        )}
        <html.span
          style={[
            size === "card" && !strong ? textStyles.cardButton : null,
            size === "card" && strong ? textStyles.cardButtonStrong : null,
            size === "card" ? null : textStyles.button,
            props.destructive === true ? textTones.error : strong ? textTones.onStrong : null,
            dark && darkInk[ink],
            styles.label,
          ]}
        >
          {props.label}
        </html.span>
      </html.div>
    );
  }

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityState={{ disabled: unavailable, busy }}
      disabled={unavailable}
      onPress={props.onPress}
      style={fit ? undefined : flex[size]}
    >
      {({ pressed }) => draw(pressed)}
    </Pressable>
  );
}

const flex = {
  screen: { alignSelf: "stretch" },
  compact: { alignSelf: "flex-start" },
  card: { flexGrow: 1, flexBasis: 0 },
} as const;

const styles = css.create({
  button: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: layout.controlGap,
    paddingInline: layout.gutter,
    borderRadius: radii.capsule,
    borderCurve: "continuous",
  },
  label: { textAlign: "center", lineClamp: 1 },
  pressed: { opacity: states.pressedOpacity },
  disabled: { opacity: states.disabledOpacity },
});

const sizes = css.create({
  screen: { minHeight: layout.screenButton },
  compact: { minHeight: layout.target, paddingInline: layout.inset },
  card: { minHeight: layout.target },
});

const fits = css.create({
  strong: { paddingInline: space.turn },
  other: { paddingInline: layout.inset },
});

const fills = css.create({
  strong: { backgroundColor: tokens.strongAction },
  secondary: { backgroundColor: tokens.buttonFill },
  ringed: {
    backgroundColor: tokens.groupedCard,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: tokens.divider,
  },
  plain: { backgroundColor: "transparent", minHeight: layout.target },
});

const darkFills = css.create({
  strong: { backgroundColor: themes.dark.strongAction },
  secondary: { backgroundColor: themes.dark.buttonFill },
  plain: { backgroundColor: "transparent" },
});

const darkInk = css.create({
  errorInk: { color: themes.dark.errorInk },
  inkOnStrong: { color: themes.dark.inkOnStrong },
  label: { color: themes.dark.label },
});
