import type { ReactNode } from "react";
import { Image, Label, Picker, Text } from "@expo/ui/swift-ui";
import {
  accessibilityHidden,
  aspectRatio,
  background,
  font,
  foregroundStyle,
  frame,
  pickerStyle,
  resizable,
  shapes,
  tag,
} from "@expo/ui/swift-ui/modifiers";
import type { SFSymbol } from "expo-symbols";
import { settingsTile, tileTints, useTheme } from "../ui/theme.ts";
import type { TileTint } from "../ui/theme.ts";
import type { Setting } from "./preferences.ts";

export function TileIcon({ symbol, tile }: { symbol: SFSymbol; tile: TileTint }) {
  const theme = useTheme();

  return (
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
  );
}

export function TileLabel({
  title,
  symbol,
  tile,
  tone = "label",
}: {
  title: string;
  symbol: SFSymbol;
  tile: TileTint;
  tone?: "label" | "link";
}) {
  const theme = useTheme();

  return (
    <Label
      title={title}
      modifiers={[foregroundStyle(theme[tone])]}
      icon={<TileIcon symbol={symbol} tile={tile} />}
    />
  );
}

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
