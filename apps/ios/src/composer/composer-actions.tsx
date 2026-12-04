import { SymbolView } from "expo-symbols";
import { css, html } from "react-strict-dom";
import { Glyph } from "../ui/glyph.tsx";
import { Loader } from "../ui/loader.tsx";
import { tokens, useTheme, sizes, iconSizes, radii, opacities } from "../ui/theme.ts";
import { FIELD } from "./composer-geometry.ts";

const SENDING_OPACITY = 0.5;

const UNAVAILABLE_OPACITY = 0.2;

/** The field's trailing slot: mic, send, stop, stop dictation or a Loader. */
export function ComposerActions({
  recording,
  onStopDictation,
  onDictate,
  hasContent,
  sendLabel,
  sending,
  canSend,
  busy,
  onSend,
  running,
  stopping,
  onStop,
}: {
  recording: boolean;
  onStopDictation: () => void;
  onDictate: () => void;
  hasContent: boolean;
  sendLabel: string;
  sending: boolean;
  canSend: boolean;
  busy: boolean;
  onSend: () => void;
  running: boolean;
  stopping: boolean;
  onStop: () => void;
}) {
  const theme = useTheme();

  if (recording) {
    return (
      <html.button aria-label="Stop dictation" onClick={onStopDictation} style={styles.slot}>
        <html.div style={[styles.disc, styles.dictating]}>
          <SymbolView name="stop.fill" size={FIELD.stopMark} tintColor={theme.inkOnSolid} />
        </html.div>
      </html.button>
    );
  }

  if (sending) {
    return (
      <html.button aria-label={sendLabel} aria-busy disabled style={styles.slot}>
        <html.div style={[styles.disc, styles.strong, styles.sending]}>
          <Loader size={iconSizes.activity} color={theme.inkOnStrong} />
        </html.div>
      </html.button>
    );
  }

  if (hasContent) {
    return (
      <html.button
        aria-label={sendLabel}
        disabled={busy || !canSend}
        onClick={onSend}
        style={styles.slot}
      >
        <html.div style={[styles.disc, styles.strong, (busy || !canSend) && styles.unavailable]}>
          <SymbolView
            name="arrow.up"
            size={FIELD.arrow}
            weight="bold"
            tintColor={theme.inkOnStrong}
          />
        </html.div>
      </html.button>
    );
  }

  if (running) {
    return (
      <html.button
        aria-label="Stop response"
        aria-busy={stopping}
        disabled={stopping}
        onClick={onStop}
        style={styles.slot}
      >
        <html.div style={[styles.disc, styles.strong, stopping && styles.sending]}>
          {stopping ? (
            <Loader size={iconSizes.activity} color={theme.inkOnStrong} />
          ) : (
            <SymbolView name="stop.fill" size={FIELD.stopMark} tintColor={theme.inkOnStrong} />
          )}
        </html.div>
      </html.button>
    );
  }

  return (
    <html.button
      aria-label="Dictate"
      disabled={busy}
      onClick={onDictate}
      style={[styles.slot, busy && styles.muted]}
    >
      <Glyph name="mic.fill" size="button" />
    </html.button>
  );
}

const styles = css.create({
  slot: {
    display: "flex",
    justifyContent: "center",
    alignItems: "center",
    flexShrink: 0,
    width: sizes.target,
    height: sizes.target,
    borderWidth: 0,
    padding: 0,
    backgroundColor: "transparent",
    opacity: { default: 1, ":active": opacities.pressed },
  },
  muted: { opacity: opacities.disabled },
  disc: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    width: FIELD.trailingDisc,
    height: FIELD.trailingDisc,
    borderRadius: radii.capsule,
  },
  strong: { backgroundColor: tokens.strongAction },
  dictating: { backgroundColor: tokens.link },
  sending: { opacity: SENDING_OPACITY },
  unavailable: { opacity: UNAVAILABLE_OPACITY },
});
