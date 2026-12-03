import { Pressable } from "react-native";
import { css, html } from "react-strict-dom";
import type { SessionInfo } from "@nyte-ai/sdk";
import { Glyph } from "../ui/glyph.tsx";
import { ListSectionHeader } from "../ui/list-parts.tsx";
import { layout, textStyles } from "../ui/theme.ts";
import { SessionRow } from "./session-row.tsx";

export function ProjectSection({
  name,
  sessions,
  now,
  collapsed,
  onToggle,
}: {
  name: string;
  sessions: readonly SessionInfo[];
  now: number;
  collapsed: boolean;
  onToggle: () => void;
}) {
  return (
    <html.section style={styles.section}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={collapsed ? `Show ${name}` : `Hide ${name}`}
        accessibilityState={{ expanded: !collapsed }}
        onPress={onToggle}
      >
        <ListSectionHeader
          title={name}
          trailing={
            <html.div style={styles.trailing}>
              {collapsed ? <Glyph name="chevron.right" size="chevron" /> : null}
              <html.span style={textStyles.meta}>{String(sessions.length)}</html.span>
            </html.div>
          }
        />
      </Pressable>
      {collapsed
        ? null
        : sessions.map((session, index) => (
            <SessionRow
              key={session.id}
              session={session}
              now={now}
              last={index === sessions.length - 1}
            />
          ))}
    </html.section>
  );
}

const styles = css.create({
  section: { display: "flex", flexDirection: "column" },
  trailing: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: layout.glyphLabelGap,
    flexShrink: 0,
  },
});
