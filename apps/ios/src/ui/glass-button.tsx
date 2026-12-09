import type { ReactNode } from "react";
import type { ColorValue } from "react-native";
import { View } from "react-native";
import { Host } from "@expo/ui";
import { Button, HStack, Image, Label, Menu, Text } from "@expo/ui/swift-ui";
import {
  accessibilityHidden,
  accessibilityLabel,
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

const REGULAR_GLASS_PADDING = 7;

const TARGET_LABEL = sizes.target - REGULAR_GLASS_PADDING * 2;

/**
 * A press runs `onPress`; a button with `menu` opens that native menu instead, and shows a chevron.
 * The menu holds `@expo/ui/swift-ui` items: `Button`, `Section`, `Divider` and nested `Menu`.
 */
type GlassButtonTarget =
  | { onPress: () => void; menu?: never }
  | { menu: ReactNode; onPress?: never };

/**
 * A control floating over scrolling content or media where no bar exists, such as jump to latest
 * or close over the camera. Screen actions are toolbar items, where iOS draws the glass. A React
 * Native wrapper carries the accessibility and the SwiftUI button inside is hidden from it, so
 * VoiceOver meets the button once. A button with a menu is SwiftUI's own `Menu`, which VoiceOver
 * reads and opens itself. A button without a `systemImage` shows its label alone. The regular
 * glass is drawn 36pt tall inside a 44pt target; `size="target"` draws the glass the whole 44pt,
 * as iOS draws a toolbar's.
 */
export function GlassButton(
  props: {
    label: string;
    systemImage?: SFSymbol;
    iconOnly?: boolean;
    size?: "regular" | "target";
    prominent?: boolean;
    /** The prominent glass's colour; the selected accent by default. */
    tint?: ColorValue;
    disabled?: boolean;
    /** What VoiceOver says for a menu button, where `label` is short for the eye. */
    accessibilityLabel?: string;
  } & GlassButtonTarget,
) {
  const theme = useTheme();
  const forcedScheme = useForcedScheme();
  const iconOnly = props.iconOnly === true;
  const prominent = props.prominent === true;
  const inactive = props.disabled === true;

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
              {props.systemImage === undefined ? null : (
                <Image systemName={props.systemImage} size={iconSizes.chip} />
              )}
              <Text modifiers={[font({ textStyle: "subheadline", weight: "medium" })]}>
                {props.label}
              </Text>
              <Image
                systemName="chevron.down"
                size={iconSizes.chevron}
                color={prominent ? theme.inkOnSolid : theme.secondaryLabel}
              />
            </HStack>
          }
          modifiers={[...style, accessibilityLabel(props.accessibilityLabel ?? props.label)]}
        >
          {props.menu}
        </Menu>
      </Host>
    );
  }

  return (
    <View
      accessible
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      accessibilityState={{ disabled: inactive }}
      onAccessibilityTap={activate}
    >
      <Host matchContents colorScheme={forcedScheme} ignoreSafeArea="all">
        <Button onPress={activate} modifiers={[accessibilityHidden(), ...style]}>
          <Label
            title={props.label}
            systemImage={props.systemImage}
            modifiers={[
              font({ textStyle: "body", weight: "semibold" }),
              ...(props.size === "target"
                ? [
                    frame({
                      minWidth: iconOnly ? TARGET_LABEL : undefined,
                      minHeight: TARGET_LABEL,
                    }),
                  ]
                : []),
              labelStyle(
                props.systemImage === undefined
                  ? "titleOnly"
                  : iconOnly
                    ? "iconOnly"
                    : "titleAndIcon",
              ),
            ]}
          />
        </Button>
      </Host>
    </View>
  );
}
