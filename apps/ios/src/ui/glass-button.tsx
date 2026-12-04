import type { ColorValue } from "react-native";
import { View } from "react-native";
import { Host } from "@expo/ui";
import { Button, HStack, Image, Label, Menu, ProgressView, Text } from "@expo/ui/swift-ui";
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
import { iconSizes, sizes, space, useForcedScheme, useTheme } from "./theme.ts";

/** One choice in the native menu a `GlassButton` opens. */
export interface GlassMenuItem {
  readonly key: string;
  readonly label: string;
  readonly systemImage?: SFSymbol;
  readonly onPress: () => void;
}

/** A press runs `onPress`; a button with `menu` opens that native menu instead, and shows a chevron. */
type GlassButtonTarget =
  | { onPress: () => void; menu?: never }
  | { menu: readonly GlassMenuItem[]; onPress?: never };

/**
 * A control floating over scrolling content or media where no bar exists, such as jump to latest
 * or close over the camera. Screen actions are toolbar items, where iOS draws the glass. A React
 * Native wrapper carries the accessibility and the SwiftUI button inside is hidden from it, so
 * VoiceOver meets the button once. A button with a menu is SwiftUI's own `Menu`, which VoiceOver
 * reads and opens itself.
 */
export function GlassButton(
  props: {
    label: string;
    systemImage: SFSymbol;
    iconOnly?: boolean;
    prominent?: boolean;
    /** The prominent glass's colour; the selected accent by default. */
    tint?: ColorValue;
    /** Shows a spinner in place of the label and ignores presses. */
    busy?: boolean;
    disabled?: boolean;
  } & GlassButtonTarget,
) {
  const theme = useTheme();
  const forcedScheme = useForcedScheme();
  const iconOnly = props.iconOnly === true;
  const prominent = props.prominent === true;
  const busy = props.busy === true;
  const inactive = props.disabled === true || busy;

  function activate() {
    if (!inactive) props.onPress?.();
  }

  const style = [
    buttonStyle(prominent ? "glassProminent" : "glass"),
    controlSize("regular"),
    buttonBorderShape(iconOnly ? "circle" : "capsule"),
    tint(prominent ? (props.tint ?? theme.selectedAccent) : theme.label),
    frame({ minWidth: sizes.target, minHeight: sizes.target }),
    contentShape(shapes.rectangle()),
    disabled(inactive),
  ];

  if (props.menu !== undefined) {
    return (
      <Host matchContents colorScheme={forcedScheme} ignoreSafeArea="all">
        <Menu
          label={
            <HStack spacing={space.glyphLabel}>
              <Image systemName={props.systemImage} size={iconSizes.chip} />
              <Text modifiers={[font({ textStyle: "subheadline", weight: "medium" })]}>
                {props.label}
              </Text>
              <Image
                systemName="chevron.down"
                size={iconSizes.chevron}
                color={theme.secondaryLabel}
              />
            </HStack>
          }
          modifiers={style}
        >
          {props.menu.map((item) => (
            <Button
              key={item.key}
              label={item.label}
              systemImage={item.systemImage}
              onPress={item.onPress}
            />
          ))}
        </Menu>
      </Host>
    );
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
        <Button onPress={activate} modifiers={[accessibilityHidden(), ...style]}>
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
