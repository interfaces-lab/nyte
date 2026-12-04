import { ActionSheetIOS, Pressable } from "react-native";
import { setStringAsync } from "expo-clipboard";
import { css, html } from "react-strict-dom";
import { useQuery } from "@tanstack/react-query";
import type { BlobId, UserContent } from "@nyte-ai/sdk";
import type { HostClient } from "@nyte-ai/sdk/client";
import { useHost } from "../computers/host-context.tsx";
import { queuedSendCopy } from "../computers/host-status.ts";
import { Glyph } from "../ui/glyph.tsx";
import { Inset } from "../ui/layout.tsx";
import { Loader } from "../ui/loader.tsx";
import { iconSizes, radii, space, textStyles, textTones, useTheme } from "../ui/theme.ts";
import { useActiveChat } from "./active-chat.tsx";
import { HumanBubble } from "./bubble.tsx";
import { partText } from "./message-rows.ts";
import type { TranscriptRow, UserDelivery } from "./transcript.ts";
import { transcript } from "./transcript-sizes.ts";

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
        <Pressable
          accessible
          accessibilityRole="text"
          accessibilityLabel={[text, photos.length > 0 ? "Attached photos" : undefined, label]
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
          <html.div style={styles.message}>
            {photos.map((photo, index) => (
              <BlobImage key={index} blob={photo.blob} mime={photo.mime} />
            ))}
            {words.length === 0 ? null : (
              <HumanBubble
                pending={row.delivery.kind !== "sent" && row.delivery.kind !== "retrying"}
              >
                {words.map((word, index) => (
                  <html.p key={index} style={[textStyles.body, textTones.inkOnSolid]}>
                    {word}
                  </html.p>
                ))}
              </HumanBubble>
            )}
          </html.div>
        </Pressable>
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
  const actions = useActiveChat().actions;
  const waiting = row.delivery.kind !== "sent" && row.delivery.kind !== "joining";
  const editable = waiting && textOnly && text !== "";

  return [
    ...(editable ? [{ name: "edit", label: "Edit", run: () => actions.edit(row, text) }] : []),
    ...(row.delivery.kind === "queued"
      ? [{ name: "send-now", label: "Send Now", run: () => actions.sendNow(row) }]
      : []),
    ...(text === ""
      ? []
      : [{ name: "copy", label: "Copy Message", run: () => void setStringAsync(text) }]),
    ...(waiting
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

async function blobUri(client: HostClient, blob: BlobId, mime: string): Promise<string> {
  const reader = await client.blob(blob);
  let binary = "";

  try {
    for await (const chunk of reader.chunks()) {
      for (const byte of chunk) binary += String.fromCharCode(byte);
    }
  } finally {
    await reader.close();
  }

  return `data:${mime};base64,${btoa(binary)}`;
}

function BlobImage({ blob, mime }: { blob: BlobId; mime: string }) {
  const client = useHost().client;

  const image = useQuery({
    queryKey: ["blob", blob],
    staleTime: Number.POSITIVE_INFINITY,
    queryFn: () => blobUri(client, blob, mime),
  });

  return <html.img alt="Message attachment" src={image.data} style={styles.photo} />;
}

const styles = css.create({
  message: {
    display: "flex",
    flexDirection: "column",
    alignItems: "flex-end",
    gap: space.tight,
    maxWidth: "100%",
  },
  photo: {
    width: transcript.photo,
    height: transcript.photo,
    borderRadius: radii.bubble,
    objectFit: "cover",
  },
  delivery: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: space.glyphLabel,
  },
  deliveryText: { flexShrink: 1, textAlign: "end" },
});
