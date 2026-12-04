import type { ColorValue } from "react-native";
import { View } from "react-native";
import { Host } from "@expo/ui";
import { Button, Label, ProgressView } from "@expo/ui/swift-ui";
import {
  accessibilityHidden,
  buttonBorderShape,
  buttonStyle,
  contentShape,
  controlSize,
  disabled,
  font,
  frame,
  labelStyle,
  shapes,
  tint,
} from "@expo/ui/swift-ui/modifiers";
import type { SFSymbol } from "expo-symbols";
import { sizes, useForcedScheme, useTheme } from "./theme.ts";

/**
 * A control floating over scrolling content or media where no bar exists, such as jump to latest
 * or close over the camera. Screen actions are toolbar items, where iOS draws the glass. A React
 * Native wrapper carries the accessibility and the SwiftUI button inside is hidden from it, so
 * VoiceOver meets the button once.
 */
export function GlassButton(props: {
  label: string;
  systemImage: SFSymbol;
  iconOnly?: boolean;
  prominent?: boolean;
  /** The prominent glass's colour; the selected accent by default. */
  tint?: ColorValue;
  /** Shows a spinner in place of the label and ignores presses. */
  busy?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  const theme = useTheme();
  const forcedScheme = useForcedScheme();
  const iconOnly = props.iconOnly === true;
  const prominent = props.prominent === true;
  const busy = props.busy === true;
  const inactive = props.disabled === true || busy;

  function activate() {
    if (!inactive) props.onPress();
  }

  return (
    <View
      accessible
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityState={{ disabled: inactive, busy }}
      onAccessibilityTap={activate}
    >
      <Host matchContents colorScheme={forcedScheme} ignoreSafeArea="all">
        <Button
          onPress={activate}
          modifiers={[
            accessibilityHidden(),
            buttonStyle(prominent ? "glassProminent" : "glass"),
            controlSize("regular"),
            buttonBorderShape(iconOnly ? "circle" : "capsule"),
            tint(prominent ? (props.tint ?? theme.selectedAccent) : theme.label),
            frame({ minWidth: sizes.target, minHeight: sizes.target }),
            contentShape(shapes.rectangle()),
            disabled(inactive),
          ]}
        >
          {busy ? (
            <ProgressView />
          ) : (
            <Label
              title={props.label}
              systemImage={props.systemImage}
              modifiers={[
                font({ textStyle: "body", weight: "semibold" }),
                labelStyle(iconOnly ? "iconOnly" : "titleAndIcon"),
              ]}
            />
          )}
        </Button>
      </Host>
    </View>
  );
}
