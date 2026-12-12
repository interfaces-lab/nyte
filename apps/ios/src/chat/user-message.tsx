import { ActionSheetIOS, Pressable } from "react-native";
import { setStringAsync } from "expo-clipboard";
import { css, html } from "react-strict-dom";
import type { UserContent } from "@nyte-ai/sdk";
import { useHost } from "../computers/host-context.tsx";
import { queuedSendCopy } from "../computers/host-status.ts";
import { Glyph } from "../ui/glyph.tsx";
import { Inset } from "../ui/layout.tsx";
import { Loader } from "../ui/loader.tsx";
import { iconSizes, space, textStyles, textTones, useTheme } from "../ui/theme.ts";
import { useActiveChat, usePendingActions } from "./active-chat.tsx";
import { HumanBubble } from "./bubble.tsx";
import { MessagePhotos } from "./message-photos.tsx";
import { partText } from "./message-rows.ts";
import type { TranscriptRow, UserDelivery } from "./transcript.ts";

type UserRow = Extract<TranscriptRow, { kind: "user" }>;

interface MessageChoice {
  readonly name: string;
  readonly label: string;
  readonly destructive?: true;
  readonly run: () => void;
}

/** The person's message: a compact bubble on the right, its photos, and how its delivery stands. */
export function UserMessage({ row }: { row: UserRow }) {
  const parts: Exclude<UserContent, string> =
    typeof row.content === "string" ? [{ kind: "text", text: row.content }] : row.content;

  const photos = parts.flatMap((part) => (part.kind === "file" ? [part] : []));
  const words = parts.flatMap((part) => (part.kind === "file" ? [] : [partText(part)]));
  const text = parts.flatMap((part) => (part.kind === "text" ? [part.text] : [])).join("\n");
  const label = deliveryLabel(row.delivery);
  const choices = useMessageChoices(
    row,
    text,
    parts.every((part) => part.kind === "text"),
  );

  return (
    <Inset start="text" align="end">
      <html.div style={styles.message}>
        {photos.length === 0 ? null : (
          <MessagePhotos
            files={photos}
            choices={choices}
            onLongPress={() => showChoices(choices)}
          />
        )}
        {words.length === 0 ? null : (
          <Pressable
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
            onLongPress={() => showChoices(choices)}
          >
            <HumanBubble pending={row.delivery.kind !== "sent" && row.delivery.kind !== "retrying"}>
              {words.map((word, index) => (
                <html.p key={index} style={[textStyles.body, textTones.inkOnSolid]}>
                  {word}
                </html.p>
              ))}
            </HumanBubble>
          </Pressable>
        )}
        {label === undefined ? null : <Delivery delivery={row.delivery} label={label} />}
      </html.div>
    </Inset>
  );
}

function Delivery({ delivery, label }: { delivery: UserDelivery; label: string }) {
  const theme = useTheme();
  const hostName = useHost().host.name;
  const away = useActiveChat().away;
  const unsent = delivery.kind === "sending" || delivery.kind === "retrying";

  if (unsent && away !== undefined) {
    return (
      <html.div style={styles.delivery}>
        <Glyph name="clock" size="chevron" tone="secondaryLabel" />
        <html.span style={[textStyles.meta, styles.deliveryText]}>
          {queuedSendCopy(hostName)}
        </html.span>
      </html.div>
    );
  }

  if (delivery.kind === "retrying") {
    return (
      <html.div role="alert" style={styles.delivery}>
        <Glyph name="exclamationmark.circle.fill" size="chip" tone="errorInk" />
        <html.span style={[textStyles.meta, textTones.errorInk, styles.deliveryText]}>
          {label}
        </html.span>
      </html.div>
    );
  }

  return (
    <html.div style={styles.delivery}>
      {delivery.kind === "queued" ? (
        <Glyph name="clock" size="chevron" tone="secondaryLabel" />
      ) : (
        <Loader size={iconSizes.chevron} color={theme.secondaryLabel} />
      )}
      <html.span style={[textStyles.meta, styles.deliveryText]}>{label}</html.span>
    </html.div>
  );
}

function deliveryLabel(delivery: UserDelivery): string | undefined {
  switch (delivery.kind) {
    case "sent":
      return undefined;
    case "sending":
      return "Sending…";
    case "retrying":
      return `Couldn't send · ${delivery.reason}. Retrying…`;
    case "queued":
      return "Queued after this run";
    case "joining":
      return "Adding to this response";
    default: {
      const exhaustive: never = delivery;

      return exhaustive;
    }
  }
}

function useMessageChoices(row: UserRow, text: string, textOnly: boolean): MessageChoice[] {
  const waiting = row.delivery.kind !== "sent" && row.delivery.kind !== "joining";
  const actions = usePendingActions(waiting);
  const editable = actions !== undefined && textOnly && text !== "";

  return [
    ...(editable ? [{ name: "edit", label: "Edit", run: () => actions.edit(row, text) }] : []),
    ...(actions && row.delivery.kind === "queued"
      ? [{ name: "send-now", label: "Send Now", run: () => actions.sendNow(row) }]
      : []),
    ...(text === ""
      ? []
      : [{ name: "copy", label: "Copy Message", run: () => void setStringAsync(text) }]),
    ...(actions
      ? [
          {
            name: "remove",
            label: "Remove",
            destructive: true as const,
            run: () => actions.withdraw(row),
          },
        ]
      : []),
  ];
}

function showChoices(choices: readonly MessageChoice[]): void {
  if (choices.length === 0) return;
  const destructive = choices.findIndex((choice) => choice.destructive === true);

  ActionSheetIOS.showActionSheetWithOptions(
    {
      options: ["Cancel", ...choices.map((choice) => choice.label)],
      cancelButtonIndex: 0,
      destructiveButtonIndex: destructive === -1 ? undefined : destructive + 1,
    },
    (index) => choices[index - 1]?.run(),
  );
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
