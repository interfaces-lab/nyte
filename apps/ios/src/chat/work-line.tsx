import { Keyboard, Pressable } from "react-native";
import { router } from "expo-router";
import { css, html } from "react-strict-dom";
import { Glyph } from "../ui/glyph.tsx";
import { haptic } from "../ui/haptics.ts";
import { Inset } from "../ui/layout.tsx";
import { StatusGlyph } from "../ui/status-glyph.tsx";
import { opacities, space, textStyles, tokens } from "../ui/theme.ts";
import { useActiveChat } from "./active-chat.tsx";
import type { WorkRow } from "./transcript.ts";
import { lineHitSlop, transcript } from "./transcript-sizes.ts";
import { workTitle, workWords } from "./work-words.ts";
import type { WorkWords } from "./work-words.ts";

/**
 * One muted line for a stretch of work, before the text it produced. Finished work has no glyph;
 * work that runs, needs the person or failed keeps one. Tapping it opens the run sheet.
 */
export function WorkLine({ row }: { row: WorkRow }) {
  const active = useActiveChat();

  const words = workWords(row, {
    asking: active.question !== undefined,
    frozen: !active.chat.fresh,
    agentTitle: (session) =>
      active.children.find((child) => child.id === session)?.name ?? undefined,
  });

  const opens = row.steps.length > 0 && words.tone !== "needsYou";
  const spoken = [workTitle(words), words.note].filter((part) => part !== undefined).join(". ");

  if (!opens) {
    return (
      <Inset>
        <WorkLineBody words={words} pressed={false} />
      </Inset>
    );
  }

  const openRun = () => {
    Keyboard.dismiss();
    haptic("light");
    router.push({
      pathname: "/chat/[id]/run",
      params: { id: active.session, work: row.id, head: active.head },
    });
  };

  return (
    <Inset>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={spoken}
        accessibilityHint="Shows the work"
        hitSlop={lineHitSlop}
        onPress={openRun}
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
  opens = false,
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
        <html.span style={[textStyles.content, styles.muted]}>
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
