import { Host } from "@expo/ui";
import { Picker, Text } from "@expo/ui/swift-ui";
import { pickerStyle, tag } from "@expo/ui/swift-ui/modifiers";
import type { SFSymbol } from "expo-symbols";
import { useForcedScheme } from "./theme.ts";

export interface MenuChoice<Value extends string> {
  value: Value;
  label: string;
}

/**
 * An in-content pull-down choice drawn by SwiftUI, which marks the chosen item with its own
 * checkmark. It sizes itself a layout pass late, so it never goes in a toolbar.
 */
export function MenuPicker<Value extends string>({
  label,
  systemImage,
  value,
  choices,
  onChange,
}: {
  /** What the choice is about, read by VoiceOver; the menu shows the chosen label. */
  label: string;
  systemImage?: SFSymbol;
  value: Value;
  choices: readonly MenuChoice<Value>[];
  onChange: (value: Value) => void;
}) {
  const forcedScheme = useForcedScheme();

  return (
    <Host matchContents colorScheme={forcedScheme}>
      <Picker
        label={label}
        systemImage={systemImage}
        selection={value}
        onSelectionChange={onChange}
        modifiers={[pickerStyle("menu")]}
      >
        {choices.map((choice) => (
          <Text key={choice.value} modifiers={[tag(choice.value)]}>
            {choice.label}
          </Text>
        ))}
      </Picker>
    </Host>
  );
}
