import type { ReactNode } from "react";
import { View } from "react-native";
import { Host } from "@expo/ui";
import { Button, HStack, Image, Label, Menu, Text } from "@expo/ui/swift-ui";
import {
  accessibilityHidden,
  accessibilityLabel,
  glassEffect,
  padding,
  buttonStyle,
  contentShape,
  menuIndicator,
  disabled,
  font,
  frame,
  labelStyle,
  shapes,
  tint,
} from "@expo/ui/swift-ui/modifiers";
import type { SFSymbol } from "expo-symbols";
import { iconSizes, sizes, space, useForcedScheme, useTheme } from "./theme.ts";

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
 * glass is drawn 36pt tall inside a 44pt target. `size="target"` draws the glass the whole 44pt,
 * as iOS draws a toolbar's. `size="large"` fills the width at 50pt, as a floating screen's main
 * action, up to `sizes.actionColumn`.
 */
export function GlassButton(
  props: {
    label: string;
    systemImage?: SFSymbol;
    iconOnly?: boolean;
    size?: "regular" | "target" | "large";
    prominent?: boolean;
    /** The prominent glass's colour, as a hex string. Defaults to the link colour. */
    tint?: string;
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

  const large = props.size === "large";
  const diameter = diameterFor(props.size);
  const style = [
    buttonStyle("plain"),
    menuIndicator("hidden"),
    tint(prominent ? (props.tint ?? theme.link) : theme.label),
    padding({ horizontal: iconOnly ? 0 : large ? space.gutter : sizes.chipPadding }),
    frame({
      minWidth: iconOnly ? diameter : undefined,
      maxWidth: large ? sizes.actionColumn : undefined,
      minHeight: diameter,
    }),
    glassEffect({
      shape: iconOnly ? "circle" : "capsule",
      glass: {
        variant: "regular",
        interactive: true,
        tint: prominent ? `${props.tint ?? theme.link}38` : theme.glassButtonTint,
      },
    }),
    frame({ minWidth: sizes.target, minHeight: sizes.target }),
    contentShape(shapes.rectangle()),
    disabled(inactive),
  ];

  if (props.menu !== undefined) {
    return (
      <Host
        matchContents={large ? fillWidth : true}
        style={large ? stretch : undefined}
        colorScheme={forcedScheme}
        ignoreSafeArea="all"
      >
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
                color={prominent ? theme.link : theme.secondaryLabel}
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
      style={large ? stretch : undefined}
    >
      <Host
        matchContents={large ? fillWidth : true}
        colorScheme={forcedScheme}
        ignoreSafeArea="all"
      >
        <Button onPress={activate} modifiers={[accessibilityHidden(), ...style]}>
          <Label
            title={props.label}
            systemImage={props.systemImage}
            modifiers={[
              font({ textStyle: "body", weight: "semibold" }),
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

function diameterFor(size: "regular" | "target" | "large" | undefined): number {
  if (size === "large") return sizes.screenButton;

  return size === "target" ? sizes.target : sizes.target - space.control;
}

const fillWidth = { vertical: true } as const;

const stretch = { alignSelf: "stretch" } as const;
