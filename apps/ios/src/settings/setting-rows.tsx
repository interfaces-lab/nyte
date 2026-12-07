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
  shadow,
  shapes,
  tag,
  tint,
} from "@expo/ui/swift-ui/modifiers";
import type { SFSymbol } from "expo-symbols";
import { litTile, litTints, settingsTile } from "../ui/theme.ts";
import type { LitTint, Theme } from "../ui/theme.ts";
import type { Setting } from "./preferences.ts";

/** The modifiers every Settings page's `Form` carries: its inline bar title and the app's tint. */
export function pageModifiers(title: string, theme: Theme) {
  return [navigationTitle(title), navigationBarTitleDisplayMode("inline"), tint(theme.link)];
}

/**
 * A top-level Settings row's label: a white symbol on a lit tile beside the title, the same tile the
 * chat and command rows lead with, drawn here by SwiftUI.
 */
export function TileLabel({
  title,
  symbol,
  tile,
}: {
  title: string;
  symbol: SFSymbol;
  tile: LitTint;
}) {
  return (
    <Label
      title={title}
      icon={
        <Image
          systemName={symbol}
          color={litTile.ink}
          modifiers={[
            resizable(),
            aspectRatio({ contentMode: "fit" }),
            frame({ width: settingsTile.glyph, height: settingsTile.glyph }),
            shadow({ radius: 0.5, y: 1, color: GLYPH_DROP }),
            frame({ width: settingsTile.size, height: settingsTile.size }),
            background(
              {
                type: "linearGradient",
                colors: [...litTints[tile]],
                startPoint: { x: 0.5, y: 0 },
                endPoint: { x: 0.5, y: 1 },
              },
              shapes.roundedRectangle({
                cornerRadius: settingsTile.radius,
                roundedCornerStyle: "continuous",
              }),
            ),
            shadow({ radius: 1, y: 1, color: TILE_DROP }),
            accessibilityHidden(),
          ]}
        />
      }
    />
  );
}

const GLYPH_DROP = `${litTile.glyphDrop}${alphaHex(litTile.glyphDropOpacity)}`;

const TILE_DROP = `${litTile.drop}${alphaHex(litTile.dropOpacity)}`;

function alphaHex(opacity: number): string {
  return Math.round(opacity * 255)
    .toString(16)
    .padStart(2, "0");
}

/**
 * A short choice. As a `menu` the current value and ⇅ trail the label; as a `page` the value and a
 * chevron do, and the choices open on their own page, as a top-level Settings row does.
 */
export function ChoicePicker<Value extends string>({
  label,
  setting,
  opens = "menu",
}: {
  label: ReactNode;
  setting: Setting<Value>;
  opens?: "menu" | "page";
}) {
  return (
    <Picker
      label={label}
      selection={setting.value}
      onSelectionChange={setting.select}
      modifiers={[pickerStyle(opens === "page" ? "navigationLink" : "menu")]}
    >
      {setting.choices.map((choice) => (
        <Text key={choice.value} modifiers={[tag(choice.value)]}>
          {choice.label}
        </Text>
      ))}
    </Picker>
  );
}
