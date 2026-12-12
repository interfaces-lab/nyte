import { Host } from "@expo/ui";
import { Button, ContentUnavailableView } from "@expo/ui/swift-ui";
import { buttonStyle, controlSize, tint } from "@expo/ui/swift-ui/modifiers";
import type { SFSymbol } from "expo-symbols";
import { useForcedScheme, useTheme } from "./theme.ts";

export interface UnavailableAction {
  label: string;
  onPress: () => void;
  /** Draws the action filled, for the one thing to do next. */
  prominent?: boolean;
}

/**
 * Why there is nothing to show — empty, failed or not found — drawn as SwiftUI's
 * `ContentUnavailableView`. It takes its parent's width and its content's height; the parent
 * centres it.
 */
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
        buttonStyle(action.prominent ? "borderedProminent" : "bordered"),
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
