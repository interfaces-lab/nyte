import type { ReactNode } from "react";
import { Image, Label, Picker, Text } from "@expo/ui/swift-ui";
import {
  accessibilityHidden,
  aspectRatio,
  background,
  font,
  foregroundStyle,
  frame,
  navigationBarTitleDisplayMode,
  navigationTitle,
  pickerStyle,
  resizable,
  shapes,
  tag,
  tint,
} from "@expo/ui/swift-ui/modifiers";
import type { SFSymbol } from "expo-symbols";
import { settingsTile, tileTints, useTheme } from "../ui/theme.ts";
import type { Theme, TileTint } from "../ui/theme.ts";
import type { Setting } from "./preferences.ts";

export function pageModifiers(title: string, theme: Theme) {
  return [navigationTitle(title), navigationBarTitleDisplayMode("inline"), tint(theme.link)];
}

/** Only the top-level form uses a colored tile. */
export function TileLabel({
  title,
  symbol,
  tile,
}: {
  title: string;
  symbol: SFSymbol;
  tile: TileTint;
}) {
  const theme = useTheme();

  return (
    <Label
      title={title}
      modifiers={[foregroundStyle(theme.label)]}
      icon={
        <Image
          systemName={symbol}
          color={theme.inkOnSolid}
          modifiers={[
            font({ textStyle: "body", weight: "semibold" }),
            resizable(),
            aspectRatio({ contentMode: "fit" }),
            frame({ width: settingsTile.glyph, height: settingsTile.glyph }),
            frame({ width: settingsTile.size, height: settingsTile.size }),
            background(
              tileTints[tile],
              shapes.roundedRectangle({
                cornerRadius: settingsTile.radius,
                roundedCornerStyle: "continuous",
              }),
            ),
            accessibilityHidden(),
          ]}
        />
      }
    />
  );
}

/** Short choices stay in place and show their current value on the row. */
export function ChoicePicker<Value extends string>({
  label,
  setting,
}: {
  label: ReactNode;
  setting: Setting<Value>;
}) {
  return (
    <Picker
      label={label}
      selection={setting.value}
      onSelectionChange={setting.select}
      modifiers={[pickerStyle("menu")]}
    >
      {setting.choices.map((choice) => (
        <Text key={choice.value} modifiers={[tag(choice.value)]}>
          {choice.label}
        </Text>
      ))}
    </Picker>
  );
}
