import { ProgressView, Text } from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  controlSize,
  font,
  foregroundStyle,
} from "@expo/ui/swift-ui/modifiers";
import type { ClientConnection } from "@nyte-ai/sdk/client";
import { useLink } from "../computers/live.ts";
import { useTheme } from "../ui/theme.ts";

export type HostStatus = "checking" | "connected" | "unreachable" | "refused";

const statusLabels: Record<HostStatus, string> = {
  checking: "Checking…",
  connected: "Connected",
  refused: "Not accepted",
  unreachable: "Unreachable",
};

export function useHostStatus(client: ClientConnection): HostStatus {
  const link = useLink(client);

  if (link.kind === "connecting" || link.kind === "away") return "checking";

  if (link.kind === "refused" && link.reason === "auth") return "refused";

  if (link.kind === "refused" || link.kind === "closed") return "unreachable";

  return "connected";
}

/** The active host's link: a spinner while checking, then the outcome in green or red. A subtitle sits under a row's title in the smaller style. */
export function HostStatusText({
  status,
  subtitle = false,
}: {
  status: HostStatus;
  subtitle?: boolean;
}) {
  const theme = useTheme();

  if (status === "checking") {
    return (
      <ProgressView
        modifiers={[
          controlSize(subtitle ? "small" : "regular"),
          accessibilityLabel(statusLabels.checking),
        ]}
      />
    );
  }

  return (
    <Text
      modifiers={[
        ...(subtitle ? [font({ textStyle: "subheadline" })] : []),
        foregroundStyle(status === "connected" ? theme.successInk : theme.errorInk),
      ]}
    >
      {statusLabels[status]}
    </Text>
  );
}
