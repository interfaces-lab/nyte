import type { ReactNode } from "react";
import { Image, Label, Picker, Text } from "@expo/ui/swift-ui";
import {
  accessibilityHidden,
  aspectRatio,
  background,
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
import { useTheme, settingsTile, tileTints } from "../ui/theme.ts";
import type { Theme, TileTint } from "../ui/theme.ts";
import type { Setting } from "./preferences.ts";

/** The modifiers every Settings page's `Form` carries: its inline bar title and the app's tint. */
export function pageModifiers(title: string, theme: Theme) {
  return [navigationTitle(title), navigationBarTitleDisplayMode("inline"), tint(theme.link)];
}

/** A top-level Settings row's label: a white symbol on a tinted tile beside the title, as iOS Settings draws it. */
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
      icon={
        <Image
          systemName={symbol}
          color={theme.inkOnSolid}
          modifiers={[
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

/** A short choice as an inline menu picker: the current value and ⇅ trail the label. */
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
