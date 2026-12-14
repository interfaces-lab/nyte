import { HStack, Image, ProgressView, Text } from "@expo/ui/swift-ui";
import { accessibilityHidden, font, foregroundStyle } from "@expo/ui/swift-ui/modifiers";
import type { StatusCopy } from "../computers/host-status.ts";
import { space, useTheme } from "./theme.ts";

/** The same connection label appears in Settings, host details and Tailscale. */
export function HostStatusBadge({ copy }: { copy: StatusCopy }) {
  const theme = useTheme();
  const warns = copy.glyph === "warning" || copy.glyph === "blocked";
  const ink =
    copy.glyph === undefined ? theme.successInk : warns ? theme.errorInk : theme.secondaryLabel;

  return (
    <HStack spacing={space.glyphLabel}>
      {copy.shown && copy.glyph === "progress" ? (
        <ProgressView modifiers={[accessibilityHidden()]} />
      ) : null}
      {warns ? (
        <Image
          systemName="exclamationmark.circle.fill"
          color={ink}
          modifiers={[font({ textStyle: "footnote" }), accessibilityHidden()]}
        />
      ) : null}
      <Text modifiers={[font({ textStyle: "body", weight: "medium" }), foregroundStyle(ink)]}>
        {copy.label}
      </Text>
    </HStack>
  );
}
