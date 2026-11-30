import { Link } from "expo-router";
import { Pressable } from "react-native";
import { GlassView } from "expo-glass-effect";
import { SymbolView } from "expo-symbols";
import { css, html } from "react-strict-dom";
import type { SessionId } from "@nyte-ai/sdk";
import type { HeadView } from "@nyte-ai/sdk/client";
import { controls, spacing, textStyles, tokens, useTheme } from "../ui/theme.ts";

export function ReviewStrip({
  changes,
  sessionId,
}: {
  changes: HeadView["changes"];
  sessionId: SessionId;
}) {
  const theme = useTheme();
  const added = changes.reduce((total, file) => total + file.added, 0);
  const removed = changes.reduce((total, file) => total + file.removed, 0);
  const files = changes.length === 1 ? "1 file changed" : `${String(changes.length)} files changed`;

  return (
    <Link href={`/review/${sessionId}`} asChild>
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={`Review, ${files}, ${String(added)} added, ${String(removed)} removed`}
      >
        {({ pressed }) => (
          <GlassView isInteractive style={capsule}>
            <html.div style={[styles.row, pressed && styles.pressed]}>
              <SymbolView
                name="arrow.triangle.branch"
                size={controls.iconSm}
                tintColor={theme.muted}
              />
              <html.span style={[textStyles.body, styles.label]}>{files}</html.span>
              <html.span style={[textStyles.secondary, styles.count]}>
                <html.span style={styles.success}>{`+${String(added)} `}</html.span>
                <html.span style={styles.danger}>{`\u2212${String(removed)}`}</html.span>
              </html.span>
              <SymbolView
                name="chevron.right"
                size={controls.iconXs}
                weight="semibold"
                tintColor={theme.interactiveTertiary}
              />
            </html.div>
          </GlassView>
        )}
      </Pressable>
    </Link>
  );
}

const capsule = {
  borderRadius: controls.touchTarget / 2,
  borderCurve: "continuous",
  marginBottom: spacing.sm,
} as const;

const styles = css.create({
  row: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    minHeight: controls.touchTarget,
    paddingInline: spacing.lg,
  },
  pressed: { opacity: controls.pressedOpacity },
  label: { flexGrow: 1, textAlign: "start" },
  count: { fontVariant: "tabular-nums" },
  success: { color: tokens.success },
  danger: { color: tokens.danger },
});
