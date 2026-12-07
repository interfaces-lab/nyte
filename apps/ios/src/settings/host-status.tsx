import { HStack, Image, Text } from "@expo/ui/swift-ui";
import { accessibilityHidden, font, foregroundStyle } from "@expo/ui/swift-ui/modifiers";
import { useHostStatus } from "../computers/host-context.tsx";
import { space, useTheme } from "../ui/theme.ts";

/**
 * The active host's status as a row's short label: medium green while connected, red with a
 * warning glyph when it needs you, secondary otherwise. As a subtitle it takes the footnote style.
 */
export function ActiveHostStatus({ subtitle = false }: { subtitle?: boolean }) {
  const theme = useTheme();
  const { status, copy } = useHostStatus();
  const connected = status.kind === "live" || status.kind === "syncing";
  const warns = copy.glyph === "warning" || status.kind === "blocked";
  const textStyle = subtitle ? "footnote" : "body";
  const style = subtitle ? [font({ textStyle })] : [];

  if (connected) {
    return (
      <Text modifiers={[font({ textStyle, weight: "medium" }), foregroundStyle(theme.successInk)]}>
        {copy.label}
      </Text>
    );
  }

  if (!warns) {
    return <Text modifiers={[...style, foregroundStyle(theme.secondaryLabel)]}>{copy.label}</Text>;
  }

  return (
    <HStack spacing={space.tight}>
      <Image
        systemName="exclamationmark.circle.fill"
        color={theme.errorInk}
        modifiers={[font({ textStyle: subtitle ? "caption" : "footnote" }), accessibilityHidden()]}
      />
      <Text modifiers={[...style, foregroundStyle(theme.errorInk)]}>{copy.label}</Text>
    </HStack>
  );
}
