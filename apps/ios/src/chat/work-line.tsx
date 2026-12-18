import { useIsFocused } from "expo-router";
import { useState } from "react";
import { Pressable } from "react-native";
import { randomUUID } from "expo-crypto";
import { css, html } from "react-strict-dom";
import type { ChatsRetry, IdEntry } from "@nyte-ai/sdk/server";
import { formatWholeDuration, retryLabel, secondsUntil } from "@nyte-ai/sdk/view";
import type { Recovery } from "@nyte-ai/sdk/view";
import { describeError } from "../computers/connection.ts";
import { useHost } from "../computers/host-context.tsx";
import { Button } from "../ui/button.tsx";
import { haptic } from "../ui/haptics.ts";
import { useSecondClock } from "../ui/second-clock.ts";
import { toast } from "../ui/toast.tsx";
import { Glyph } from "../ui/glyph.tsx";
import { Inset } from "../ui/layout.tsx";
import { StatusGlyph } from "../ui/status-glyph.tsx";
import { iconSizes, opacities, space, textStyles, tokens } from "../ui/theme.ts";
import { useChatPresentation } from "./active-chat.tsx";
import { useActivityElapsed, useActivityLabel } from "./activity-timing.ts";
import { openActivity } from "./open-activity.ts";
import type { WorkRow, WorkWords } from "./transcript-items.ts";
import { lineHitSlop, transcript } from "./transcript-sizes.ts";
import { Text } from "@nyte-ai/ui/text";

/**
 * A turn's one quiet line, which opens its steps. While the run works and the pane shows, its
 * label is paced and it keeps time; decisions and endings appear at once.
 */
export function WorkLine({ row }: { row: WorkRow }) {
  const shown = useIsFocused();

  if (row.startedAt !== undefined && shown) {
    return (
      <LiveLine key={row.id} label={row.words.lead} startedAt={row.startedAt} turn={row.turn} />
    );
  }

  if (row.words.retry !== undefined && shown) {
    return <RetryLine words={row.words} retry={row.words.retry} turn={row.turn} />;
  }

  return (
    <>
      <ActivityLine words={row.words} turn={row.turn} />
      {row.words.recovery === undefined ? null : <RecoveryNote recovery={row.words.recovery} />}
    </>
  );
}

function RetryLine({ words, retry, turn }: { words: WorkWords; retry: ChatsRetry; turn: IdEntry }) {
  const now = useSecondClock(true);

  return (
    <ActivityLine
      words={{ ...words, note: retryLabel(retry, secondsUntil(retry.until, now)) }}
      turn={turn}
    />
  );
}

function RecoveryNote({ recovery }: { recovery: Recovery }) {
  const host = useHost().host.name;

  switch (recovery) {
    case "compact":
      return <CompactAction />;
    case "switch-model":
      return <Note text="Choose another model below, then reply." />;
    case "sign-in":
      return <Note text={`Sign in to the provider again on ${host}, then reply.`} />;
    default: {
      const exhaustive: never = recovery;

      return exhaustive;
    }
  }
}

function Note({ text }: { text: string }) {
  return (
    <Inset start="composer" end="composer">
      <Text size="base" tone="secondary" tabular style={styles.note}>
        {text}
      </Text>
    </Inset>
  );
}

function CompactAction() {
  const { chat, connection, away } = useChatPresentation();
  const [compacting, setCompacting] = useState(false);

  const compact = () => {
    if (away !== undefined) {
      haptic("error");
      toast.error("Couldn't compact the chat", away);

      return;
    }

    setCompacting(true);
    connection
      .call("chats.compact", { chat, id: `entry_${randomUUID()}` })
      .catch((cause: unknown) => toast.error("Couldn't compact the chat", describeError(cause)))
      .finally(() => setCompacting(false));
  };

  return (
    <Inset start="composer" end="composer">
      <html.div style={styles.action}>
        <Button
          label="Compact chat"
          systemImage="arrow.down.right.and.arrow.up.left"
          variant="secondary"
          size="small"
          busy={compacting}
          onPress={compact}
        />
      </html.div>
    </Inset>
  );
}

function LiveLine({ label, startedAt, turn }: { label: string; startedAt: number; turn: IdEntry }) {
  const lead = useActivityLabel(label);
  const elapsed = useActivityElapsed(startedAt);
  const detail = elapsed > 0 ? `· ${formatWholeDuration(elapsed)}` : undefined;

  return <ActivityLine words={{ tone: "working", lead, detail, note: undefined }} turn={turn} />;
}

function ActivityLine({ words, turn }: { words: WorkWords; turn: IdEntry }) {
  const { chat } = useChatPresentation();

  return (
    <Inset start="composer" end="composer">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[words.lead, words.detail, words.note].filter(Boolean).join(" ")}
        accessibilityHint="View activity"
        hitSlop={lineHitSlop}
        onPress={() => openActivity(chat, turn)}
      >
        {({ pressed }) => <WorkLineBody words={words} pressed={pressed} opens />}
      </Pressable>
    </Inset>
  );
}

/** The line itself. One that `opens` ends in a chevron. */
export function WorkLineBody({
  words,
  pressed,
  opens,
}: {
  words: WorkWords;
  pressed: boolean;
  opens?: boolean;
}) {
  const live = words.tone === "working" || words.tone === "retrying" || words.tone === "needsYou";

  return (
    <html.div
      aria-live={live ? "polite" : undefined}
      style={[styles.line, pressed && styles.pressed]}
    >
      {words.tone === "done" || words.tone === "stopped" ? null : (
        <StatusGlyph status={words.tone} size="status" />
      )}
      <html.div style={styles.text}>
        <html.span
          style={[textStyles.content, styles.muted, words.tone === "working" && styles.compact]}
        >
          <html.span style={leadTones[words.tone]}>{words.lead}</html.span>
          {words.detail === undefined ? null : (
            <html.span style={[detailTones[words.tone]]}>{` ${words.detail}`}</html.span>
          )}
        </html.span>
        {words.note === undefined ? null : (
          <Text size="base" tone="secondary" tabular>
            {words.note}
          </Text>
        )}
      </html.div>
      {opens ? <Glyph name="chevron.right" size="chevron" tone="tertiaryLabel" /> : null}
    </html.div>
  );
}

const styles = css.create({
  line: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: space.glyphLabel,
    minHeight: transcript.line,
    paddingBlock: space.tight,
  },
  pressed: { opacity: opacities.pressed },
  text: { display: "flex", flexDirection: "column", flexShrink: 1, minWidth: 0 },
  compact: { lineClamp: 1, textAlign: "start" },
  muted: { color: tokens.secondaryLabel, fontVariant: "tabular-nums", textAlign: "start" },
  note: { margin: 0, paddingStart: iconSizes.status + space.glyphLabel, textAlign: "start" },
  action: {
    display: "flex",
    flexDirection: "row",
    paddingStart: iconSizes.status + space.glyphLabel,
  },
});

const leadTones = css.create({
  working: { color: tokens.label },
  retrying: { color: tokens.label },
  needsYou: { color: tokens.needsYou, fontWeight: 500 },
  failed: { color: tokens.errorInk },
  stale: { color: tokens.secondaryLabel },
  done: { color: tokens.secondaryLabel },
  stopped: { color: tokens.secondaryLabel },
});

const detailTones = css.create({
  working: { fontWeight: 400 },
  retrying: { fontWeight: 400 },
  needsYou: { color: tokens.needsYou, fontWeight: 500 },
  failed: { fontWeight: 400 },
  stale: { fontWeight: 400 },
  done: { fontWeight: 400 },
  stopped: { fontWeight: 400 },
});
