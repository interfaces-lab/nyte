import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { SymbolView } from "expo-symbols";
import { css, html } from "react-strict-dom";
import { controls, radii, spacing, tokens, useTheme } from "../ui/theme.ts";
import { Loader } from "../ui/loader.tsx";

export function ComposerActions({
  attach,
  recording,
  onStopDictation,
  onDictate,
  hasContent,
  sendLabel,
  sending,
  busy,
  onSend,
}: {
  attach: ReactNode;
  recording: boolean;
  onStopDictation: () => void;
  onDictate: () => void;
  hasContent: boolean;
  sendLabel: string;
  sending: boolean;
  busy: boolean;
  onSend: () => void;
}) {
  const theme = useTheme();

  return (
    <View pointerEvents="box-none" style={field.actions}>
      {attach}
      <View style={field.spacer} pointerEvents="none" />
      {recording ? (
        <html.button aria-label="Stop dictation" onClick={onStopDictation} style={styles.primary}>
          <SymbolView name="stop.circle.fill" size={28} tintColor={theme.accent} />
        </html.button>
      ) : hasContent ? (
        <html.button
          aria-label={sendLabel}
          aria-busy={sending}
          disabled={busy}
          onClick={onSend}
          style={styles.primary}
        >
          <html.div style={styles.send}>
            {sending ? (
              <Loader size={20} color={theme.onPrimary} />
            ) : (
              <SymbolView name="arrow.up" size={19} tintColor={theme.onPrimary} weight="semibold" />
            )}
          </html.div>
        </html.button>
      ) : (
        <html.button
          aria-label="Dictate"
          disabled={busy}
          onClick={onDictate}
          style={styles.primary}
        >
          <html.div style={styles.microphone}>
            <SymbolView name="mic.fill" size={16} tintColor={theme.muted} />
          </html.div>
        </html.button>
      )}
    </View>
  );
}

const field = StyleSheet.create({
  actions: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
    paddingHorizontal: 2,
    paddingBottom: 2,
    minHeight: controls.touchTarget + 2,
  },
  spacer: { flex: 1 },
});

const styles = css.create({
  primary: {
    display: "flex",
    justifyContent: "center",
    alignItems: "center",
    flexShrink: 0,
    width: controls.touchTarget,
    height: controls.touchTarget,
    borderWidth: 0,
    padding: 0,
    opacity: {
      default: 1,
      ":active": controls.pressedOpacity,
      ":disabled": controls.disabledOpacity,
    },
  },
  send: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    width: 34,
    height: 34,
    borderRadius: radii.pill,
    backgroundColor: tokens.primary,
  },
  microphone: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    width: controls.metaTarget,
    height: controls.metaTarget,
    borderRadius: radii.pill,
    backgroundColor: tokens.fill,
  },
});
