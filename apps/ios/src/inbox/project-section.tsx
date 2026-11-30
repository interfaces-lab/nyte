import { Pressable } from "react-native";
import { SymbolView } from "expo-symbols";
import { css, html } from "react-strict-dom";
import type { SessionInfo } from "@nyte-ai/sdk";
import { controls, list, radii, spacing, textStyles, tokens, useTheme } from "../ui/theme.ts";
import { SessionRow } from "./session-row.tsx";

export function ProjectSection({
  name,
  sessions,
  now,
  collapsed,
  onToggle,
  onNew,
}: {
  name: string;
  sessions: readonly SessionInfo[];
  now: number;
  collapsed: boolean;
  onToggle: () => void;
  onNew: (() => void) | undefined;
}) {
  const theme = useTheme();

  return (
    <html.section style={styles.section}>
      <html.div style={styles.heading}>
        <html.h2 style={[textStyles.secondary, styles.name]}>{name}</html.h2>
        {onNew === undefined ? null : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`New agent in ${name}`}
            onPress={onNew}
            hitSlop={spacing.xs}
            style={({ pressed }) => [target, pressed && pressedStyle]}
          >
            <SymbolView
              name="plus.circle.fill"
              type="hierarchical"
              size={controls.icon - 2}
              tintColor={theme.muted}
            />
          </Pressable>
        )}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={collapsed ? `Show ${name}` : `Hide ${name}`}
          accessibilityState={{ expanded: !collapsed }}
          onPress={onToggle}
          hitSlop={spacing.xs}
          style={({ pressed }) => [target, pressed && pressedStyle]}
        >
          <SymbolView
            name={collapsed ? "chevron.right" : "chevron.down"}
            size={controls.iconSm}
            weight="semibold"
            tintColor={theme.muted}
          />
        </Pressable>
      </html.div>
      {collapsed ? null : (
        <html.div style={styles.group}>
          {sessions.map((session, index) => (
            <SessionRow
              key={session.id}
              session={session}
              now={now}
              last={index === sessions.length - 1}
            />
          ))}
        </html.div>
      )}
    </html.section>
  );
}

const target = {
  width: controls.touchTarget - spacing.sm,
  height: controls.touchTarget - spacing.sm,
  alignItems: "center",
  justifyContent: "center",
} as const;

const pressedStyle = { opacity: controls.pressedOpacity } as const;

const styles = css.create({
  section: { display: "flex", flexDirection: "column" },
  heading: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    paddingInlineStart: list.groupMargin + list.groupInset,
    paddingInlineEnd: list.groupMargin,
    paddingTop: spacing.sm,
    paddingBottom: spacing.xs,
  },
  name: { margin: 0, flexGrow: 1, fontWeight: 600, textAlign: "start", lineClamp: 1 },
  group: {
    display: "flex",
    flexDirection: "column",
    marginInline: list.groupMargin,
    backgroundColor: tokens.surface,
    borderRadius: radii.group,
    borderCurve: "continuous",
    overflow: "hidden",
  },
});
