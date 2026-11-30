import { useState } from "react";
import { ScrollView } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { SymbolView } from "expo-symbols";
import { css, html } from "react-strict-dom";
import { GlassButton } from "../ui/glass-button.tsx";
import { controls, spacing, textStyles, tokens, useTheme } from "../ui/theme.ts";
import { failureCopy, SHARE_LOCATION } from "./connect-copy.ts";
import type { HostRecovery } from "./host-context.tsx";
import { NytePlate } from "./nyte-mark.tsx";

export function ConnectWelcome({
  notice,
  recovery,
  onScan,
  onManual,
}: {
  notice: string | undefined;
  recovery: HostRecovery | undefined;
  onScan: () => void;
  onManual: () => void;
}) {
  const insets = useSafeAreaInsets();
  const theme = useTheme();
  const [forgetting, setForgetting] = useState(false);

  const copy =
    recovery === undefined
      ? {
          title: "Pair with Your Computer",
          body: `On your computer, open Nyte › ${SHARE_LOCATION} and choose Pair Device. Then scan the code it shows.`,
        }
      : failureCopy(recovery.failure, recovery.connection.name);

  return (
    <ScrollView contentInsetAdjustmentBehavior="never" contentContainerStyle={scrollContent}>
      <html.div style={[styles.page, styles.safeArea(insets.top, insets.bottom)]}>
        <html.div style={styles.intro}>
          <html.div style={styles.icon}>
            <NytePlate size={96} dimmed={recovery !== undefined} />
            {recovery === undefined ? null : (
              <html.div style={styles.badge}>
                <SymbolView
                  name="exclamationmark.triangle.fill"
                  size={17}
                  tintColor={theme.warning}
                />
              </html.div>
            )}
          </html.div>
          <html.h1 style={[textStyles.title, styles.heading]}>{copy.title}</html.h1>
          <html.p style={[textStyles.secondary, styles.body]}>{copy.body}</html.p>
        </html.div>
        <html.div style={styles.actions}>
          {notice === undefined ? null : (
            <html.p role="alert" style={[textStyles.secondary, styles.notice]}>
              {notice}
            </html.p>
          )}
          {recovery === undefined ? (
            <>
              <GlassButton
                label="Scan Pairing Code"
                systemImage="qrcode.viewfinder"
                prominent
                fill
                onPress={onScan}
              />
              <GlassButton label="Connect Manually" fill onPress={onManual} />
            </>
          ) : (
            <>
              <GlassButton label="Try Again" prominent fill onPress={recovery.retry} />
              <GlassButton label="Edit Address" fill onPress={onManual} />
              {recovery.others.map((other) => (
                <GlassButton
                  key={other.url}
                  label={`Switch to ${other.name}`}
                  systemImage="arrow.left.arrow.right"
                  fill
                  onPress={() => void recovery.switchTo(other)}
                />
              ))}
              <html.button
                disabled={forgetting}
                onClick={() => {
                  setForgetting(true);
                  void recovery.disconnect().finally(() => setForgetting(false));
                }}
                style={styles.forget}
              >
                <html.span style={[textStyles.body, styles.danger]}>Forget This Host</html.span>
              </html.button>
            </>
          )}
        </html.div>
      </html.div>
    </ScrollView>
  );
}

const scrollContent = { flexGrow: 1 } as const;

const styles = css.create({
  page: {
    display: "flex",
    flexDirection: "column",
    flexGrow: 1,
    backgroundColor: tokens.background,
  },
  safeArea: (top: number, bottom: number) => ({
    paddingTop: top + spacing.lg,
    paddingBottom: bottom + spacing.sm,
  }),
  intro: {
    display: "flex",
    flexDirection: "column",
    flexGrow: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.sm,
    paddingInline: 36,
    paddingBlock: spacing.xxl,
  },
  icon: { position: "relative", paddingBottom: spacing.md },
  badge: {
    position: "absolute",
    right: -8,
    bottom: spacing.md - 8,
    width: 32,
    height: 32,
    borderRadius: 16,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: tokens.surface,
  },
  heading: { margin: 0, textAlign: "center" },
  body: { margin: 0, textAlign: "center", textWrap: "balance" },
  actions: {
    display: "flex",
    flexDirection: "column",
    gap: spacing.sm,
    paddingInline: spacing.gutter,
  },
  notice: { margin: 0, paddingBottom: spacing.sm, textAlign: "center" },
  forget: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    minHeight: controls.touchTarget,
    borderWidth: 0,
    backgroundColor: "transparent",
    opacity: { default: 1, ":active": controls.pressedOpacity },
  },
  danger: { color: tokens.danger, textAlign: "center" },
});
