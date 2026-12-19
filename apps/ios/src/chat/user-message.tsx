import { View } from "react-native";
import { css, html } from "react-strict-dom";
import { useHost } from "../computers/host-context.tsx";
import { queuedSendCopy } from "../computers/host-status.ts";
import { Glyph } from "../ui/glyph.tsx";
import { Inset } from "../ui/layout.tsx";
import { Loader } from "../ui/loader.tsx";
import { iconSizes, space, textStyles, textTones, useTheme } from "../ui/theme.ts";
import { useChatPresentation } from "./active-chat.tsx";
import { HumanBubble } from "./bubble.tsx";
import { useMessageChoices } from "./chat-actions.ts";
import { MessageContextMenu } from "./message-context-menu.tsx";
import { MessagePhotos } from "./message-photos.tsx";
import type { TranscriptRow, UserDelivery } from "./transcript-items.ts";
import { Text } from "@nyte-ai/ui/text";

type UserRow = Extract<TranscriptRow, { kind: "user" }>;

/**
 * The person's message: a compact bubble on the right, its files, and how its delivery stands.
 * Holding the bubble or a file opens the message's choices in a context menu.
 */
export function UserMessage({ row }: { row: UserRow }) {
  const presentation = useChatPresentation();
  const label = deliveryLabel(row.delivery);
  const choices = useMessageChoices(row);

  return (
    <Inset start="text" end="composer" align="end">
      <html.div style={styles.message}>
        {row.files.length === 0 ? null : (
          <MessagePhotos chat={presentation.chat} files={row.files} choices={choices} />
        )}
        {row.text === "" ? null : (
          <MessageContextMenu choices={choices}>
            <View
              accessible
              accessibilityRole="text"
              accessibilityLabel={[row.text, label]
                .filter((part) => part !== undefined && part !== "")
                .join(". ")}
              accessibilityActions={choices.map((choice) => ({
                name: choice.name,
                label: choice.label,
              }))}
              onAccessibilityAction={({ nativeEvent }) => {
                choices.find((choice) => choice.name === nativeEvent.actionName)?.run();
              }}
            >
              <HumanBubble
                pending={row.delivery.kind !== "sent" && row.delivery.kind !== "refused"}
              >
                <html.p style={[textStyles.body, textTones.inkOnSolid]}>{row.text}</html.p>
              </HumanBubble>
            </View>
          </MessageContextMenu>
        )}
        {label === undefined ? null : <Delivery delivery={row.delivery} label={label} />}
      </html.div>
    </Inset>
  );
}

function Delivery({ delivery, label }: { delivery: UserDelivery; label: string }) {
  const theme = useTheme();
  const hostName = useHost().host.name;
  const away = useChatPresentation().away;
  const unsent = delivery.kind === "sending" || delivery.kind === "refused";

  if (unsent && away !== undefined) {
    return (
      <html.div style={styles.delivery}>
        <Glyph name="clock" size="chevron" tone="secondaryLabel" />
        <Text size="base" tone="secondary" tabular style={styles.deliveryText}>
          {queuedSendCopy(hostName)}
        </Text>
      </html.div>
    );
  }

  if (delivery.kind === "refused") {
    return (
      <html.div role="alert" style={styles.delivery}>
        <Glyph name="exclamationmark.circle.fill" size="chip" tone="errorInk" />
        <Text size="base" tone="danger" tabular style={styles.deliveryText}>
          {label}
        </Text>
      </html.div>
    );
  }

  return (
    <html.div style={styles.delivery}>
      {delivery.kind === "queued" || delivery.kind === "held" ? (
        <Glyph name="clock" size="chevron" tone="secondaryLabel" />
      ) : (
        <Loader size={iconSizes.chevron} color={theme.secondaryLabel} />
      )}
      <Text size="base" tone="secondary" tabular style={styles.deliveryText}>
        {label}
      </Text>
    </html.div>
  );
}

function deliveryLabel(delivery: UserDelivery): string | undefined {
  switch (delivery.kind) {
    case "sent":
      return undefined;
    case "sending":
      return "Sending…";
    case "refused":
      return `Couldn't send · ${delivery.reason}`;
    case "queued":
      return "Queued after this run";
    case "held":
      return "Held until you send it";
    case "joining":
      return "Joins at the next step · Hold to send now";
    default: {
      const exhaustive: never = delivery;

      return exhaustive;
    }
  }
}

const styles = css.create({
  message: {
    display: "flex",
    flexDirection: "column",
    alignItems: "flex-end",
    gap: space.tight,
    maxWidth: "100%",
  },
  delivery: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: space.glyphLabel,
  },
  deliveryText: { flexShrink: 1, textAlign: "end" },
});
