import { Host } from "@expo/ui";
import { Button, ContentUnavailableView } from "@expo/ui/swift-ui";
import { buttonStyle, controlSize, tint } from "@expo/ui/swift-ui/modifiers";
import type { SFSymbol } from "expo-symbols";
import { useForcedScheme, useTheme } from "./theme.ts";

export interface UnavailableAction {
  label: string;
  onPress: () => void;
  prominent?: boolean;
}

export function Unavailable({
  title,
  description,
  systemImage,
  actions,
}: {
  title: string;
  description?: string;
  systemImage?: SFSymbol;
  actions?: readonly UnavailableAction[];
}) {
  const forcedScheme = useForcedScheme();
  const theme = useTheme();

  const buttons = actions?.map((action) => (
    <Button
      key={action.label}
      label={action.label}
      onPress={action.onPress}
      modifiers={[
        buttonStyle(action.prominent ? "glassProminent" : "glass"),
        controlSize("large"),
        tint(action.prominent ? theme.selectedAccent : theme.label),
      ]}
    />
  ));

  return (
    <Host matchContents={{ vertical: true }} colorScheme={forcedScheme} style={host}>
      <ContentUnavailableView
        title={title}
        description={description}
        systemImage={systemImage}
        actions={buttons}
      />
    </Host>
  );
}

const host = { alignSelf: "stretch" } as const;
