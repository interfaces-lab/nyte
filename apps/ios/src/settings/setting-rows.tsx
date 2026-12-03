import { ActionSheetIOS } from "react-native";
import type { SFSymbol } from "expo-symbols";
import { Glyph } from "../ui/glyph.tsx";
import { SettingsRow } from "../ui/group.tsx";
import type { Setting } from "./preferences.ts";

export function ChoiceRow<Value extends string>({
  label,
  icon,
  last = false,
  setting,
}: {
  label: string;
  icon?: SFSymbol;
  last?: boolean;
  setting: Setting<Value>;
}) {
  return (
    <SettingsRow
      label={label}
      value={setting.label}
      accessory="menu"
      last={last}
      leading={icon === undefined ? undefined : <Glyph name={icon} />}
      onPress={() =>
        ActionSheetIOS.showActionSheetWithOptions(
          {
            title: label,
            options: [...setting.choices.map((choice) => choice.label), "Cancel"],
            cancelButtonIndex: setting.choices.length,
          },
          (index) => {
            const choice = setting.choices[index];

            if (choice !== undefined) setting.select(choice.value);
          },
        )
      }
    />
  );
}
