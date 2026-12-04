import { useState } from "react";
import { ActionSheetIOS, Pressable } from "react-native";
import { Link } from "expo-router";
import { setStringAsync } from "expo-clipboard";
import { css, html } from "react-strict-dom";
import { useQuery } from "@tanstack/react-query";
import type { BlobId, PartId, SessionId, SessionInfo, UserContent } from "@nyte-ai/sdk";
import type { HostClient } from "@nyte-ai/sdk/client";
import { sessionMark, toolStatus } from "@nyte-ai/plugin/client/presentation";
import type { TaskState } from "@nyte-ai/plugin/client/presentation";
import { useHost, useHostStatus } from "../computers/host-context.tsx";
import { hostUnavailableReason, queuedSendCopy } from "../computers/host-status.ts";
import { Gutter } from "../ui/layout.tsx";
import { Lane, Row } from "../ui/row.tsx";
import { Glyph, StateGlyph } from "../ui/glyph.tsx";
import type { State } from "../ui/glyph.tsx";
import { Loader } from "../ui/loader.tsx";
import {
  cardParts,
  glyphs,
  layout,
  radii,
  rowHeights,
  space,
  states,
  textStyles,
  textTones,
  tokens,
  transcript,
  useTheme,
} from "../ui/theme.ts";
import { runLine } from "./transcript-rows.ts";
import type { ChatRow, RunTone, Sender, ToolActivity, UserDelivery } from "./transcript-rows.ts";
import { activitySummary } from "./tool-activity-sheet.tsx";
import { CanvasFrame } from "./canvas-frame.tsx";
import { Markdown } from "./markdown.tsx";
import { AssistantBlock, HumanBubble } from "./bubble.tsx";
import { Marker } from "./marker.tsx";
import { delegateName } from "./delegate-names.ts";

type UserRow = Extract<ChatRow, { kind: "user" }>;

type ActivityRow = Extract<ChatRow, { kind: "activity" }>;

export interface QueuedActions {
  edit: (item: UserRow, text: string) => void;
  sendNow: (item: UserRow) => void;
  remove: (item: UserRow) => void;
}

interface Choice {
  name: string;
  label: string;
  run: () => void;
}

const DAY = 24 * 60 * 60_000;

const WIDE = /^\s*(?:```|~~~|\|.*\|\s*$)/mu;

export function MessageRow({
  item,
  mark,
  asking,
  now,
  parentName,
  delegateNames,
  subagents,
  queued,
  onOpenActivity,
  onReport,
  onOpenCanvas,
}: {
  item: ChatRow;
  mark: TaskState;
  asking: boolean;
  now: number;
  parentName: string;
  delegateNames: ReadonlyMap<SessionId, string>;
  subagents: readonly SessionInfo[];
  queued: QueuedActions;
  onOpenActivity: (item: ActivityRow) => void;
  onReport: (part: PartId, message: string) => void;
  onOpenCanvas: (part: PartId) => void;
}) {
  return (
    <html.div style={styles.row}>
      {item.kind === "user" ? (
        <UserMessage item={item} queued={queued} />
      ) : item.kind === "relayed" ? (
        <RelayedMessage item={item} speaker={speakerName(item.from, parentName, delegateNames)} />
      ) : item.kind === "time" ? (
        <Timestamp at={item.at} now={now} />
      ) : item.kind === "assistant" ? (
        <AssistantMessage item={item} />
      ) : item.kind === "canvas" ? (
        <CanvasFrame
          item={item}
          onReport={(message) => onReport(item.part, message)}
          onExpand={() => onOpenCanvas(item.part)}
        />
      ) : item.kind === "subagent" ? (
        <SubagentCard
          item={item}
          info={subagents.find((child) => child.id === item.child)}
          delegateNames={delegateNames}
        />
      ) : item.kind === "activity" ? (
        <RunStatus
          item={item}
          mark={mark}
          asking={asking}
          delegateNames={delegateNames}
          onOpenActivity={onOpenActivity}
        />
      ) : item.kind === "summary" ? (
        <Summary text={item.text} />
      ) : (
        <Marker>{item.text}</Marker>
      )}
    </html.div>
  );
}

function UserMessage({ item, queued }: { item: UserRow; queued: QueuedActions }) {
  const content = item.content;
  const parts: Exclude<UserContent, string> =
    typeof content === "string" ? [{ kind: "text", text: content }] : content;

  const photos = parts.flatMap((part) => (part.kind === "file" ? [part] : []));
  const words = parts.filter((part) => part.kind !== "file");
  const text = parts.flatMap((part) => (part.kind === "text" ? [part.text] : [])).join("\n");
  const status = deliveryLabel(item.delivery);
  const pending = item.delivery.kind !== "sent" && item.delivery.kind !== "retrying";
  const editable = parts.every((part) => part.kind === "text") && text !== "";
  const sheet = messageChoices(item, text, editable, queued);

  const actions = [
    ...sheet.choices,
    ...(sheet.destructive === undefined ? [] : [sheet.destructive]),
  ];

  return (
    <Gutter start="column" align="end">
      <html.div style={styles.human}>
        <Pressable
          accessible
          accessibilityRole="text"
          accessibilityLabel={[text, photos.length > 0 ? "Attached photos" : "", status ?? ""]
            .filter(Boolean)
            .join(". ")}
          accessibilityActions={actions.map(({ name, label }) => ({ name, label }))}
          onAccessibilityAction={({ nativeEvent }) => {
            actions.find((action) => action.name === nativeEvent.actionName)?.run();
          }}
          onLongPress={() => showMessageSheet(sheet)}
        >
          <html.div style={styles.human}>
            {photos.map((photo, index) => (
              <BlobImage key={index} blob={photo.blob} mime={photo.mime} />
            ))}
            {words.length === 0 ? null : (
              <HumanBubble pending={pending}>
                {words.map((part, index) => (
                  <html.p key={index} style={[textStyles.body, textTones.onSolid]}>
                    {part.kind === "text"
                      ? part.text
                      : part.kind === "skill"
                        ? `/${part.name}`
                        : part.kind === "excerpt"
                          ? part.text
                          : `@${part.path}`}
                  </html.p>
                ))}
              </HumanBubble>
            )}
          </html.div>
        </Pressable>
        <Delivery delivery={item.delivery} label={status} />
      </html.div>
    </Gutter>
  );
}

function Delivery({ delivery, label }: { delivery: UserDelivery; label: string | undefined }) {
  const theme = useTheme();
  const host = useHost().host;
  const status = useHostStatus().status;
  const unsent = delivery.kind === "sending" || delivery.kind === "retrying";

  if (label === undefined) return null;

  if (unsent && hostUnavailableReason(status, host.name) !== undefined) {
    return (
      <html.div style={styles.delivery}>
        <Glyph name="clock" size="chevron" tone="secondaryLabel" />
        <html.span style={[textStyles.meta, styles.deliveryText]}>
          {queuedSendCopy(host.name)}
        </html.span>
      </html.div>
    );
  }

  if (delivery.kind === "retrying") {
    return (
      <html.div role="alert" style={styles.delivery}>
        <Glyph name="exclamationmark.circle.fill" size="chip" tone="failed" />
        <html.span style={[textStyles.meta, textTones.error, styles.deliveryText]}>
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
        <Loader size={glyphs.chevron} color={theme.secondaryLabel} />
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

function messageChoices(
  item: UserRow,
  text: string,
  editable: boolean,
  actions: QueuedActions,
): { choices: Choice[]; destructive: Choice | undefined } {
  const waiting = item.delivery.kind !== "sent" && item.delivery.kind !== "joining";
  const copy = { name: "copy", label: "Copy Message", run: () => void setStringAsync(text) };

  const choices = [
    ...(waiting && editable
      ? [{ name: "edit", label: "Edit", run: () => actions.edit(item, text) }]
      : []),
    ...(item.delivery.kind === "queued"
      ? [{ name: "send-now", label: "Send Now", run: () => actions.sendNow(item) }]
      : []),
    ...(text === "" ? [] : [copy]),
  ];

  return {
    choices,
    destructive: waiting
      ? { name: "remove", label: "Remove", run: () => actions.remove(item) }
      : undefined,
  };
}

function showMessageSheet({ choices, destructive }: ReturnType<typeof messageChoices>) {
  const all = destructive === undefined ? choices : [...choices, destructive];

  if (all.length === 0) return;
  ActionSheetIOS.showActionSheetWithOptions(
    {
      options: ["Cancel", ...all.map((choice) => choice.label)],
      cancelButtonIndex: 0,
      destructiveButtonIndex: destructive === undefined ? undefined : all.length,
    },
    (index) => all[index - 1]?.run(),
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
  const { client } = useHost();

  const image = useQuery({
    queryKey: ["blob", blob],
    staleTime: Number.POSITIVE_INFINITY,
    queryFn: () => blobUri(client, blob, mime),
  });

  return <html.img alt="Message attachment" src={image.data} style={styles.photo} />;
}

function Timestamp({ at, now }: { at: number; now: number }) {
  return (
    <Gutter align="center">
      <html.div style={styles.timestamp}>
        <html.p style={[textStyles.meta, styles.timestampText]}>{timestamp(at, now)}</html.p>
      </html.div>
    </Gutter>
  );
}

function timestamp(at: number, now: number): string {
  const date = new Date(at);
  const today = new Date(now);
  const time = date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const days = Math.round((startOfDay(today) - startOfDay(date)) / DAY);

  if (days <= 0) return `Today ${time}`;

  if (days === 1) return `Yesterday ${time}`;

  if (days < 7) return `${date.toLocaleDateString(undefined, { weekday: "long" })} ${time}`;

  const day = date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: date.getFullYear() === today.getFullYear() ? undefined : "numeric",
  });

  return `${day}, ${time}`;
}

function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

function AssistantMessage({ item }: { item: Extract<ChatRow, { kind: "assistant" }> }) {
  if (!/\S/u.test(item.text)) return null;

  return (
    <Gutter end={WIDE.test(item.text) ? "gutter" : "answer"}>
      <AssistantBlock>
        <Markdown text={item.text} streaming={item.streaming} copyMessage />
      </AssistantBlock>
    </Gutter>
  );
}

function speakerName(
  from: Sender,
  parentName: string,
  delegateNames: ReadonlyMap<SessionId, string>,
): string {
  switch (from.kind) {
    case "parent":
      return `${parentName} asks`;
    case "subagent":
      return `${delegateNames.get(from.session) ?? "Subagent"} reports`;
    case "job":
      return "Background job reports";
    default: {
      const exhaustive: never = from;

      return exhaustive;
    }
  }
}

function RelayedMessage({
  item,
  speaker,
}: {
  item: Extract<ChatRow, { kind: "relayed" }>;
  speaker: string;
}) {
  return (
    <Gutter end={WIDE.test(item.text) ? "gutter" : "answer"}>
      <AssistantBlock>
        <html.div style={styles.relayed}>
          <html.span style={textStyles.meta}>{speaker}</html.span>
          {/\S/u.test(item.text) ? <Markdown text={item.text} copyMessage /> : null}
        </html.div>
      </AssistantBlock>
    </Gutter>
  );
}

function subagentState(
  info: SessionInfo | undefined,
  tool: ToolActivity,
): { state: State; label: string } {
  if (info === undefined) {
    switch (toolStatus(tool).tone) {
      case "running":
        return { state: "working", label: "Working" };
      case "attention":
        return { state: "needsYou", label: "Needs an answer" };
      case "failure":
        return { state: "failed", label: "Failed" };
      case "stopped":
        return { state: "neutral", label: "Stopped" };
      case "success":
        return { state: "finished", label: "Finished" };
    }
  }

  switch (sessionMark(info)) {
    case "working":
    case "background":
      return { state: "working", label: "Working" };
    case "retrying":
      return { state: "retrying", label: "Retrying" };
    case "waiting":
      return { state: "needsYou", label: "Needs an answer" };
    case "failed":
      return { state: "failed", label: "Failed" };
    case "done":
      return { state: "finished", label: "Finished" };
  }
}

function SubagentCard({
  item,
  info,
  delegateNames,
}: {
  item: Extract<ChatRow, { kind: "subagent" }>;
  info: SessionInfo | undefined;
  delegateNames: ReadonlyMap<SessionId, string>;
}) {
  const name = info?.name ?? delegateName(item.delegate, delegateNames);
  const { state, label } = subagentState(info, item.tool);

  return (
    <Gutter end="answer">
      <Link href={`/chat/${item.child}`} asChild>
        <Pressable accessibilityRole="link" accessibilityLabel={`Open subagent ${name}, ${label}`}>
          {({ pressed }) => (
            <html.div style={[styles.card, pressed && styles.pressed]}>
              <StateGlyph state={state} size="activity" />
              <html.div style={styles.cardText}>
                <html.span style={[textStyles.rowTitle, styles.clamp]}>{name}</html.span>
                <html.span style={[textStyles.meta, styles.clamp]}>
                  {"Subagent · "}
                  <html.span style={textTones[state]}>{label}</html.span>
                </html.span>
              </html.div>
              <Glyph name="chevron.right" size="chevron" tone="tertiaryLabel" />
            </html.div>
          )}
        </Pressable>
      </Link>
    </Gutter>
  );
}

function RunGlyph({ tone }: { tone: RunTone }) {
  if (tone === "done") return <Glyph name="checkmark.circle.fill" size="status" />;

  if (tone === "stopped") return <Glyph name="stop.circle.fill" size="status" />;

  return <StateGlyph state={tone} size="status" />;
}

function RunStatus({
  item,
  mark,
  asking,
  delegateNames,
  onOpenActivity,
}: {
  item: ActivityRow;
  mark: TaskState;
  asking: boolean;
  delegateNames: ReadonlyMap<SessionId, string>;
  onOpenActivity: (item: ActivityRow) => void;
}) {
  const activity =
    item.parts.length === 0 ? undefined : activitySummary(item.parts, delegateNames).title;

  const line = runLine(item.run, { mark, asking, activity });
  const opens = item.parts.length > 0 && line.tone !== "needsYou";
  const live = item.run.kind === "live";
  const spoken = [line.lead, line.detail, line.note].filter(Boolean).join(". ");

  return (
    <html.div aria-live={live ? "polite" : undefined}>
      <Lane kind="status">
        <Row
          height="compact"
          last
          leading={<RunGlyph tone={line.tone} />}
          label={opens ? `${spoken}. Show activity` : spoken}
          onPress={opens ? () => onOpenActivity(item) : undefined}
          title={
            <html.div style={styles.runTitle}>
              <html.div style={styles.runText}>
                <html.span style={[textStyles.content, leadTones[line.tone], live && styles.clamp]}>
                  {line.lead}
                  {line.detail === undefined ? null : (
                    <html.span
                      style={line.tone === "needsYou" ? undefined : textTones.secondary}
                    >{` · ${line.detail}`}</html.span>
                  )}
                </html.span>
                {line.note === undefined ? null : (
                  <html.span style={textStyles.meta}>{line.note}</html.span>
                )}
              </html.div>
              {opens ? <Glyph name="chevron.right" size="chevron" /> : null}
            </html.div>
          }
        />
      </Lane>
    </html.div>
  );
}

function Summary({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false);
  const label = expanded ? "Hide conversation summary" : "Conversation summary";

  return (
    <html.div style={styles.summary}>
      <Lane kind="status">
        <Row
          height="compact"
          last
          leading={<Glyph name="text.alignleft" size="status" />}
          label={label}
          onPress={() => setExpanded(!expanded)}
          title={
            <html.div style={styles.runTitle}>
              <html.span style={[textStyles.content, styles.runText]}>{label}</html.span>
              <Glyph name={expanded ? "chevron.up" : "chevron.down"} size="chevron" />
            </html.div>
          }
        />
      </Lane>
      {expanded ? (
        <Gutter end="answer">
          <AssistantBlock>
            <Markdown text={text} />
          </AssistantBlock>
        </Gutter>
      ) : null}
    </html.div>
  );
}

const leadTones = css.create({
  working: { color: tokens.label },
  retrying: { color: tokens.label },
  done: { color: tokens.label },
  stopped: { color: tokens.label },
  needsYou: { color: tokens.needsYou },
  failed: { color: tokens.failed },
});

const styles = css.create({
  row: { display: "flex", flexDirection: "column", paddingTop: space.slot },
  human: {
    display: "flex",
    flexDirection: "column",
    alignItems: "flex-end",
    gap: space.hairline,
    maxWidth: "100%",
  },
  relayed: { display: "flex", flexDirection: "column", gap: cardParts.headerGap },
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
    gap: layout.glyphLabelGap,
  },
  deliveryText: { flexShrink: 1, textAlign: "end" },
  timestamp: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    minHeight: transcript.timestamp,
  },
  timestampText: { margin: 0, textAlign: "center" },
  card: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: space.slot,
    minHeight: rowHeights.double,
    paddingBlock: space.control,
    paddingInline: space.gutter,
    backgroundColor: tokens.paperCard,
    borderRadius: radii.card,
    borderCurve: "continuous",
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: tokens.divider,
  },
  pressed: { opacity: states.pressedOpacity },
  cardText: {
    display: "flex",
    flexDirection: "column",
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 0,
  },
  clamp: { lineClamp: 1, textAlign: "start" },
  runTitle: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: space.control,
    minWidth: 0,
  },
  runText: { display: "flex", flexDirection: "column", flexShrink: 1, minWidth: 0 },
  summary: { display: "flex", flexDirection: "column", gap: space.slot },
});
