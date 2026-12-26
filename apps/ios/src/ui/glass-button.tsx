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
  foregroundStyle,
  frame,
  labelStyle,
  shapes,
  tint,
} from "@expo/ui/swift-ui/modifiers";
import type { SFSymbol } from "expo-symbols";
import { iconSizes, sizes, space, useForcedScheme, useTheme } from "./theme.ts";

type GlassButtonTarget =
  | { onPress: () => void; menu?: never }
  | { menu: ReactNode; onPress?: never };

export function GlassButton(
  props: {
    label: string;
    systemImage?: SFSymbol;
    iconOnly?: boolean;
    size?: "regular" | "target" | "bar" | "large";
    prominent?: boolean;
    tint?: string;
    tone?: "neutral" | "danger";
    disabled?: boolean;
    accessibilityLabel?: string;
  } & GlassButtonTarget,
) {
  const theme = useTheme();
  const forcedScheme = useForcedScheme();
  const iconOnly = props.iconOnly === true;
  const prominent = props.prominent === true;
  const inactive = props.disabled === true;
  const danger = props.tone === "danger";
  const accent = prominent ? (props.tint ?? theme.accent) : undefined;
  const glassTint = danger ? theme.glassDangerTint : (accent ?? theme.glassTint);

  function activate() {
    if (!inactive) props.onPress?.();
  }

  const large = props.size === "large";
  const diameter = diameterFor(props.size);
  const style = [
    buttonStyle("plain"),
    menuIndicator("hidden"),
    tint(accent === undefined ? theme.label : theme.inkOnAccent),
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
        tint: glassTint,
      },
    }),
    frame({ minWidth: sizes.target, minHeight: sizes.target }),
    contentShape(shapes.rectangle()),
    ...(danger ? [foregroundStyle(theme.glassDangerInk)] : []),
    ...(accent === undefined ? [] : [foregroundStyle(theme.inkOnAccent)]),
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
                color={prominent ? theme.inkOnAccent : theme.secondaryLabel}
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

function diameterFor(size: "regular" | "target" | "bar" | "large" | undefined): number {
  if (size === "large") return sizes.screenButton;

  if (size === "bar") return sizes.target + space.tight;

  return size === "target" ? sizes.target : sizes.target - space.control;
}

const fillWidth = { vertical: true } as const;

const stretch = { alignSelf: "stretch" } as const;
