import { Pressable } from "react-native";
import type { SFSymbol } from "expo-symbols";
import { css, html } from "react-strict-dom";
import { useActiveChat } from "../chat/active-chat.tsx";
import { ContextRow } from "../chat/context-row.tsx";
import { MAX_ATTACHMENTS } from "../media/attachment-limits.ts";
import { Glyph } from "../ui/glyph.tsx";
import { Inset } from "../ui/layout.tsx";
import { Loader } from "../ui/loader.tsx";
import {
  useTheme,
  space,
  sizes,
  iconSizes,
  opacities,
  textStyles,
  textTones,
} from "../ui/theme.ts";
import type { ComposerStatus } from "./composer-state.ts";
import { useComposerContext } from "./composer-context.ts";

const STOP_SLOP = (sizes.target - iconSizes.status) / 2;

/**
 * The lines above the capsule: how much of its context the chat has used, the message open for
 * editing, how a message typed during a run reaches it (with Stop, since Send holds the trailing
 * slot), and one status line.
 */
export function ComposerNotes() {
  const composer = useComposerContext();
  const status = composer.status;
  const unresponsive = composer.running && composer.stopControl === "force";
  const steering = composer.steering && !unresponsive;

  if (
    !composer.showsContext &&
    composer.edit === undefined &&
    !steering &&
    !unresponsive &&
    status === undefined
  ) {
    return null;
  }

  return (
    <Inset>
      <html.div style={styles.notes}>
        {composer.showsContext ? <ChatContext /> : null}
        {composer.edit === undefined ? null : <EditingLine />}
        {steering ? <SteeringLine /> : null}
        {unresponsive ? <UnresponsiveLine /> : null}
        {status === undefined ? null : <StatusLine status={status} />}
      </html.div>
    </Inset>
  );
}

function ChatContext() {
  const chat = useActiveChat().snapshot?.chat;

  return <ContextRow tokens={chat?.context} model={chat?.model} />;
}

function EditingLine() {
  const composer = useComposerContext();
  const queued = composer.edit?.message.kind === "queued";

  return (
    <html.div style={styles.row}>
      <NoteGlyph name="pencil" />
      <html.span style={[textStyles.meta, styles.steering]}>
        <html.span style={textTones.label}>Editing</html.span>
        {queued ? " · a queued message" : " · the chat goes on from your edit"}
      </html.span>
      <LineAction
        label="Cancel"
        accessibilityLabel="Cancel editing"
        onPress={composer.cancelEdit}
      />
    </html.div>
  );
}

function NoteGlyph({ name }: { name: SFSymbol }) {
  return (
    <html.div style={styles.glyph}>
      <Glyph name={name} size="chip" />
    </html.div>
  );
}

function LineAction({
  label,
  accessibilityLabel,
  onPress,
}: {
  label: string;
  accessibilityLabel: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      hitSlop={STOP_SLOP}
      onPress={onPress}
    >
      {({ pressed }) => (
        <html.span style={[textStyles.meta, textTones.label, pressed && styles.pressed]}>
          {label}
        </html.span>
      )}
    </Pressable>
  );
}

function UnresponsiveLine() {
  const composer = useComposerContext();

  return (
    <html.div style={styles.row}>
      <NoteGlyph name="exclamationmark.triangle" />
      <html.span style={[textStyles.meta, styles.steering]}>
        <html.span style={textTones.label}>Not responding</html.span>
        {" · stop again to force it"}
      </html.span>
      <LineAction label="Force stop" accessibilityLabel="Force stop" onPress={composer.stop} />
    </html.div>
  );
}

function SteeringLine() {
  const theme = useTheme();
  const composer = useComposerContext();
  const queue = composer.delivery === "queue";

  return (
    <html.div style={styles.row}>
      <NoteGlyph name={queue ? "text.alignleft" : "arrow.turn.up.right"} />
      <html.span style={[textStyles.meta, styles.steering]}>
        <html.span style={textTones.label}>{queue ? "Queue" : "Steer"}</html.span>
        {queue ? " · sends when this run ends" : " · changes the current response"}
      </html.span>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Stop response"
        accessibilityState={{ busy: composer.stopping, disabled: composer.stopping }}
        disabled={composer.stopping}
        hitSlop={STOP_SLOP}
        onPress={composer.stop}
      >
        {({ pressed }) =>
          composer.stopping ? (
            <Loader size={iconSizes.status} color={theme.secondaryLabel} />
          ) : (
            <html.span style={[textStyles.meta, textTones.label, pressed && styles.pressed]}>
              Stop
            </html.span>
          )
        }
      </Pressable>
    </html.div>
  );
}

function StatusLine({ status }: { status: ComposerStatus }) {
  switch (status.kind) {
    case "error":
      return (
        <html.p role="alert" style={[textStyles.meta, textTones.errorInk, styles.line]}>
          {status.text}
        </html.p>
      );
    case "blocked":
    case "queued":
    case "notice":
      return (
        <html.p role="status" style={[textStyles.meta, styles.line]}>
          {status.text}
        </html.p>
      );
    case "limit":
      return (
        <html.p style={[textStyles.meta, styles.line]}>
          {`Up to ${String(MAX_ATTACHMENTS)} attachments`}
        </html.p>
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
  steering: { flexGrow: 1, flexShrink: 1, minWidth: 0, lineClamp: 1, textAlign: "start" },
  line: { margin: 0, textAlign: "start" },
  pressed: { opacity: opacities.pressed },
});
