import { Pressable } from "react-native";
import { css, html } from "react-strict-dom";
import type { IdEntry } from "@nyte-ai/sdk/server";
import { formatWholeDuration } from "@nyte-ai/sdk/view";
import { Glyph } from "../ui/glyph.tsx";
import { Inset } from "../ui/layout.tsx";
import { StatusGlyph } from "../ui/status-glyph.tsx";
import { opacities, space, textStyles, tokens } from "../ui/theme.ts";
import { useShown } from "../workspace/pane.ts";
import { useChatPresentation } from "./active-chat.tsx";
import { useActivityElapsed, useActivityLabel } from "./activity-timing.ts";
import { openActivity } from "./open-activity.ts";
import type { WorkRow, WorkWords } from "./transcript-items.ts";
import { lineHitSlop, transcript } from "./transcript-sizes.ts";

/**
 * A turn's one quiet line, which opens its steps. While the run works and the pane shows, its
 * label is paced and it keeps time; decisions and endings appear at once.
 */
export function WorkLine({ row }: { row: WorkRow }) {
  const shown = useShown();

  if (row.startedAt !== undefined && shown) {
    return (
      <LiveLine key={row.id} label={row.words.lead} startedAt={row.startedAt} turn={row.turn} />
    );
  }

  return <ActivityLine words={row.words} turn={row.turn} />;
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
    <Inset>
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
          <html.span style={textStyles.meta}>{words.note}</html.span>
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
