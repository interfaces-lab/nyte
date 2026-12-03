import type { ComponentProps } from "react";
import { View } from "react-native";
import { router } from "expo-router";
import type { Href } from "expo-router";
import { Host } from "@expo/ui";
import { Button, Label } from "@expo/ui/swift-ui";
import {
  accessibilityHidden,
  buttonBorderShape,
  buttonStyle,
  contentTransition,
  controlSize,
  disabled,
  font,
  frame,
  labelStyle,
  tint,
} from "@expo/ui/swift-ui/modifiers";
import { layout, themes, useTheme } from "./theme.ts";

type GlassButtonProps = Required<Pick<ComponentProps<typeof Button>, "label">> &
  Pick<ComponentProps<typeof Button>, "systemImage"> & {
    disabled?: boolean;
    busy?: boolean;
    prominent?: boolean;
    accent?: "selectedAccent" | "needsYou";
    iconOnly?: boolean;
    scheme?: "dark";
  } & ({ onPress: () => void; href?: never } | { href: Href; onPress?: never });

export function GlassButton(props: GlassButtonProps) {
  const theme = useTheme();
  const iconOnly = props.iconOnly === true && props.systemImage !== undefined;
  const palette = props.scheme === "dark" ? themes.dark : theme;
  const unavailable = props.disabled === true || props.busy === true;

  function activate() {
    if (unavailable) return;

    if (props.href !== undefined) {
      router.navigate(props.href);

      return;
    }

    props.onPress();
  }

  return (
    <View
      accessible
      accessibilityRole={props.href === undefined ? "button" : "link"}
      accessibilityLabel={props.label}
      accessibilityState={{ disabled: unavailable, busy: props.busy === true }}
      onAccessibilityTap={activate}
    >
      <Host matchContents colorScheme={props.scheme} ignoreSafeArea="all">
        <Button
          onPress={activate}
          modifiers={[
            accessibilityHidden(),
            buttonStyle(props.prominent ? "glassProminent" : "glass"),
            controlSize("regular"),
            buttonBorderShape(iconOnly ? "circle" : "capsule"),
            tint(props.prominent ? palette[props.accent ?? "selectedAccent"] : palette.label),
            frame({ minWidth: layout.target, minHeight: layout.target }),
            disabled(unavailable),
          ]}
        >
          <Label
            title={props.label}
            systemImage={props.systemImage}
            modifiers={[
              font({ textStyle: "body", weight: "semibold" }),
              contentTransition("numericText"),
              labelStyle(iconOnly ? "iconOnly" : props.systemImage ? "titleAndIcon" : "titleOnly"),
            ]}
          />
        </Button>
      </Host>
    </View>
  );
}
