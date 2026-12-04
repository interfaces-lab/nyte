import { Text } from "@expo/ui/swift-ui";
import { font, foregroundStyle } from "@expo/ui/swift-ui/modifiers";
import type { HostStatus, StatusCopy } from "../computers/host-status.ts";
import { useTheme } from "../ui/theme.ts";

/** The active host's status in a row: its short label, green while connected and red when it needs you. A subtitle sits under a row's title in the smaller style. */
export function HostStatusText({
  status,
  copy,
  subtitle = false,
}: {
  status: HostStatus;
  copy: StatusCopy;
  subtitle?: boolean;
}) {
  const theme = useTheme();
  const connected = status.kind === "live" || status.kind === "syncing";
  const warns = copy.glyph === "warning";
  const ink = warns ? theme.errorInk : theme.secondaryLabel;

  return (
    <Text
      modifiers={[
        ...(subtitle ? [font({ textStyle: "subheadline" })] : []),
        foregroundStyle(connected ? theme.successInk : ink),
      ]}
    >
      {copy.label}
    </Text>
  );
}
