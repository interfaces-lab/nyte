import { Pressable } from "react-native";
import { formatWholeDuration } from "@nyte-ai/plugin/client/presentation";
import { css, html } from "react-strict-dom";
import { Glyph } from "../ui/glyph.tsx";
import { Inset } from "../ui/layout.tsx";
import { StatusGlyph } from "../ui/status-glyph.tsx";
import { opacities, space, textStyles, tokens } from "../ui/theme.ts";
import { useShown } from "../workspace/pane.ts";
import { useActiveChat, useChatPresentation } from "./active-chat.tsx";
import { useActivityElapsed, useActivityLabel } from "./activity-timing.ts";
import { openActivity } from "./open-activity.ts";
import type { WorkRow } from "./transcript.ts";
import { lineHitSlop, transcript } from "./transcript-sizes.ts";
import { workWords } from "./work-words.ts";
import type { WorkWords } from "./work-words.ts";

/** Only changing labels during routine work are paced. Decisions and terminal states appear immediately. */
export function WorkLine({ row }: { row: WorkRow }) {
  const { fresh } = useChatPresentation();
  const shown = useShown();
  const { state } = row;
  if (state.kind === "live" && fresh && state.execution.kind === "waiting") {
    return <WaitingLine row={row} />;
  }

  const words = workWords(row, { asking: false, frozen: !fresh });
  if (
    state.kind === "live" &&
    fresh &&
    shown &&
    state.execution.kind === "live" &&
    !state.execution.stopping
  ) {
    return (
      <LiveLine
        key={row.id}
        label={words.lead}
        startedAt={state.execution.run.startedAt}
        work={row.id}
      />
    );
  }

  return (
    <ActivityLine
      words={words}
      work={state.kind === "live" || row.steps.length > 0 ? row.id : undefined}
    />
  );
}

function WaitingLine({ row }: { row: WorkRow }) {
  const active = useActiveChat();
  const words = workWords(row, {
    asking: active.question !== undefined,
    frozen: !active.chat.fresh,
    agentTitle: (session) =>
      active.children.find((child) => child.id === session)?.name ?? undefined,
  });
  return <ActivityLine words={words} work={row.id} />;
}

function LiveLine({ label, startedAt, work }: { label: string; startedAt: number; work: string }) {
  const lead = useActivityLabel(label);
  const elapsed = useActivityElapsed(startedAt);
  const detail = elapsed > 0 ? `· ${formatWholeDuration(elapsed)}` : undefined;

  return <ActivityLine words={{ tone: "working", lead, detail, note: undefined }} work={work} />;
}

function ActivityLine({ words, work }: { words: WorkWords; work: string | undefined }) {
  const { session, head } = useChatPresentation();
  if (work === undefined) {
    return (
      <Inset>
        <WorkLineBody words={words} pressed={false} />
      </Inset>
    );
  }

  return (
    <Inset>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[words.lead, words.detail, words.note].filter(Boolean).join(" ")}
        accessibilityHint="View activity"
        hitSlop={lineHitSlop}
        onPress={() => openActivity(session, head, work)}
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
