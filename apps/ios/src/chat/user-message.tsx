import { View } from "react-native";
import { css, html } from "react-strict-dom";
import { shownText } from "@nyte-ai/sdk/view";
import { useHost } from "../computers/host-context.tsx";
import { queuedSendCopy } from "../computers/host-status.ts";
import { Button } from "../ui/button.tsx";
import { Glyph } from "../ui/glyph.tsx";
import { Inset } from "../ui/layout.tsx";
import { Loader } from "../ui/loader.tsx";
import { iconSizes, space, textStyles, textTones, useTheme } from "../ui/theme.ts";
import { useChatPresentation } from "./active-chat.tsx";
import { HumanBubble } from "./bubble.tsx";
import { useMessageChoices } from "./chat-actions.ts";
import type { MessageChoice } from "./chat-actions.ts";
import { MessageContextMenu } from "./message-context-menu.tsx";
import { refusedUploadLabel } from "./message-photo-layout.ts";
import { MessagePhotos } from "./message-photos.tsx";
import type { TranscriptRow, UserDelivery } from "./transcript-items.ts";
import { Text } from "@nyte-ai/ui/text";

type UserRow = Extract<TranscriptRow, { kind: "user" }>;

/** Shows the user's message, its attachments and recovery actions throughout delivery. */
export function UserMessage({ row }: { row: UserRow }) {
  const presentation = useChatPresentation();
  const label = deliveryLabel(row);
  const choices = useMessageChoices(row);
  const text = shownText(row.text);

  return (
    <Inset start="text" end="composer" align="end">
      <html.div style={styles.message}>
        {row.files.length === 0 && !row.outboxFiles?.length ? null : (
          <MessagePhotos
            chat={presentation.chat}
            files={row.files}
            outboxFiles={row.outboxFiles}
            arriving={row.arriving}
            choices={choices}
          />
        )}
        {row.text === "" ? null : (
          <MessageContextMenu choices={choices}>
            <View
              accessible
              accessibilityRole="text"
              accessibilityLabel={[text, label]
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
                <html.p style={[textStyles.body, textTones.label]}>{text}</html.p>
              </HumanBubble>
            </View>
          </MessageContextMenu>
        )}
        {label === undefined ? null : (
          <Delivery delivery={row.delivery} label={label} choices={choices} />
        )}
      </html.div>
    </Inset>
  );
}

function Delivery({
  delivery,
  label,
  choices,
}: {
  delivery: UserDelivery;
  label: string;
  choices: readonly MessageChoice[];
}) {
  const theme = useTheme();
  const hostName = useHost().host.name;
  const away = useChatPresentation().away;
  if (delivery.kind === "sending" && away !== undefined) {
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
    const edit = choices.find((choice) => choice.name === "edit");
    const retry = choices.find((choice) => choice.name === "retry");
    return (
      <html.div style={styles.refused}>
        <html.div role="alert" style={styles.delivery}>
          <Glyph name="exclamationmark.circle.fill" size="chip" tone="errorInk" />
          <Text size="base" tone="danger" tabular style={styles.deliveryText}>
            {label}
          </Text>
        </html.div>
        {edit === undefined ? null : <Button onClick={edit.run}>{edit.label}</Button>}
        {retry === undefined ? null : <Button onClick={retry.run}>{retry.label}</Button>}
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

function deliveryLabel({ delivery, outboxFiles }: UserRow): string | undefined {
  switch (delivery.kind) {
    case "sent":
      return undefined;
    case "sending":
      return "Sending…";
    case "refused":
      return `${refusedUploadLabel(outboxFiles) ?? "Couldn't send"} · ${delivery.reason}`;
    case "queued":
      return "Queued after this run";
    case "held":
      return delivery.since ?? "Held until you send it";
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
  refused: {
    display: "flex",
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "flex-end",
    maxWidth: "100%",
  },
  deliveryText: { flexShrink: 1, textAlign: "end" },
});
