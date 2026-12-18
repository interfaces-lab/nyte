import { Pressable } from "react-native";
import type { SFSymbol } from "expo-symbols";
import { css, html } from "react-strict-dom";
import { MAX_ATTACHMENTS } from "../media/attachment-limits.ts";
import { Glyph } from "../ui/glyph.tsx";
import { Inset } from "../ui/layout.tsx";
import { space, sizes, iconSizes, opacities, textTones } from "../ui/theme.ts";
import type { ComposerStatus } from "./composer-state.ts";
import { useComposerContext } from "./composer-context.ts";
import { Text } from "@nyte-ai/ui/text";

const STOP_SLOP = (sizes.target - iconSizes.status) / 2;

/**
 * The lines above the capsule: the message open for editing, a run that isn't answering Stop, and
 * one status line.
 */
export function ComposerNotes() {
  const composer = useComposerContext();
  const status = composer.status;
  const unresponsive = composer.running && composer.stopControl === "force";

  if (composer.edit === undefined && !unresponsive && status === undefined) return null;

  return (
    <Inset start="composer" end="composer">
      <html.div style={styles.notes}>
        {composer.edit === undefined ? null : (
          <NoteRow
            icon="pencil"
            title="Editing"
            detail={
              composer.edit.message.kind === "queued"
                ? " · a queued message"
                : " · the chat goes on from your edit"
            }
            action="Cancel"
            actionLabel="Cancel editing"
            onPress={composer.cancelEdit}
          />
        )}
        {unresponsive ? (
          <NoteRow
            icon="exclamationmark.triangle"
            title="Not responding"
            detail=" · stop again to force it"
            action="Force stop"
            onPress={composer.stop}
          />
        ) : null}
        {status === undefined ? null : <StatusLine status={status} />}
      </html.div>
    </Inset>
  );
}

function NoteRow({
  icon,
  title,
  detail,
  action,
  actionLabel = action,
  onPress,
}: {
  icon: SFSymbol;
  title: string;
  detail: string;
  action: string;
  actionLabel?: string;
  onPress: () => void;
}) {
  return (
    <html.div style={styles.row}>
      <html.div style={styles.glyph}>
        <Glyph name={icon} size="chip" />
      </html.div>
      <Text size="base" tone="secondary" tabular style={styles.text}>
        <html.span style={textTones.label}>{title}</html.span>
        {detail}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={actionLabel}
        hitSlop={STOP_SLOP}
        onPress={onPress}
      >
        {({ pressed }) => (
          <Text size="base" tabular style={pressed && styles.pressed}>
            {action}
          </Text>
        )}
      </Pressable>
    </html.div>
  );
}

function StatusLine({ status }: { status: ComposerStatus }) {
  switch (status.kind) {
    case "error":
      return (
        <Text size="base" tone="danger" tabular role="alert" style={styles.line}>
          {status.text}
        </Text>
      );
    case "blocked":
    case "queued":
    case "notice":
      return (
        <Text size="base" tone="secondary" tabular role="status" style={styles.line}>
          {status.text}
        </Text>
      );
    case "limit":
      return (
        <Text size="base" tone="secondary" tabular style={styles.line}>
          {`Up to ${String(MAX_ATTACHMENTS)} attachments`}
        </Text>
      );
    default: {
      const exhaustive: never = status;

      return exhaustive;
    }
  }
}

const styles = css.create({
  notes: {
    display: "flex",
    flexDirection: "column",
    gap: space.tight,
    paddingTop: space.control,
  },
  row: { display: "flex", flexDirection: "row", alignItems: "center", gap: space.glyphLabel },
  glyph: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    width: iconSizes.status,
    flexShrink: 0,
  },
  text: { flexGrow: 1, flexShrink: 1, minWidth: 0, lineClamp: 1, textAlign: "start" },
  line: { margin: 0, textAlign: "start" },
  pressed: { opacity: opacities.pressed },
});
