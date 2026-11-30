import { Link } from "expo-router";
import { Pressable } from "react-native";
import { SymbolView } from "expo-symbols";
import { GlassView } from "expo-glass-effect";
import { css, html } from "react-strict-dom";
import type { SessionInfo } from "@nyte-ai/sdk";
import { sessionMark } from "@nyte-ai/plugin/client/presentation";
import { controls, list, radii, spacing, textStyles, tokens, useTheme } from "../ui/theme.ts";
import { rowStatus } from "../inbox/sessions.ts";
import { Spinner } from "../ui/spinner.tsx";

const SHOWN = 3;

/** The subagents that are working or waiting on you, each one tap away from its own chat. */
export function SubagentStrip({ subagents }: { subagents: readonly SessionInfo[] }) {
  const theme = useTheme();

  const waiting = subagents.filter((child) => sessionMark(child) === "waiting");

  const working = subagents.filter((child) => {
    const mark = sessionMark(child);

    return mark === "working" || mark === "retrying" || mark === "background";
  });

  const active = [...waiting, ...working];

  if (active.length === 0) return null;

  return (
    <GlassView style={card}>
      {active.slice(0, SHOWN).map((child) => {
        const waiting = sessionMark(child) === "waiting";

        return (
          <Link key={child.id} href={`/chat/${child.id}`} asChild>
            <Pressable
              accessibilityRole="link"
              accessibilityLabel={`Open subagent ${child.name ?? "Subagent"}, ${rowStatus(child)}`}
            >
              {({ pressed }) => (
                <html.div style={[styles.row, pressed && styles.pressed]}>
                  {waiting ? (
                    <SymbolView
                      name="hand.raised.circle.fill"
                      type="hierarchical"
                      size={list.glyph}
                      tintColor={theme.agentAccent}
                    />
                  ) : (
                    <Spinner size={16} color={theme.accent} />
                  )}
                  <html.span style={[textStyles.secondary, styles.name]}>
                    {child.name ?? "Subagent"}
                  </html.span>
                  <html.span style={[textStyles.caption, waiting ? styles.waiting : styles.status]}>
                    {rowStatus(child)}
                  </html.span>
                  <SymbolView
                    name="chevron.right"
                    size={controls.iconXs}
                    weight="semibold"
                    tintColor={theme.interactiveTertiary}
                  />
                </html.div>
              )}
            </Pressable>
          </Link>
        );
      })}
    </GlassView>
  );
}

const card = {
  borderRadius: radii.card,
  borderCurve: "continuous",
  paddingHorizontal: spacing.lg,
  marginBottom: spacing.sm,
} as const;

const styles = css.create({
  row: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    minHeight: controls.touchTarget,
  },
  pressed: { opacity: controls.pressedOpacity },
  name: { flexGrow: 1, flexShrink: 1, textAlign: "start", lineClamp: 1, color: tokens.foreground },
  status: { flexShrink: 0, color: tokens.muted },
  waiting: { flexShrink: 0, color: tokens.agentAccent },
});
