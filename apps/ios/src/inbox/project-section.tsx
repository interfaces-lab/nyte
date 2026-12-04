import { Pressable } from "react-native";
import { css, html } from "react-strict-dom";
import type { SessionInfo } from "@nyte-ai/sdk";
import { Glyph } from "../ui/glyph.tsx";
import { ListSectionHeader } from "../ui/list-parts.tsx";
import { Lane } from "../ui/row.tsx";
import { layout, textStyles } from "../ui/theme.ts";
import { SessionRow } from "./session-row.tsx";
import type { ProjectGroup } from "./sessions.ts";

/** The Inbox's projects in order. `seenAt` marks the rows as last seen then rather than live; `open` lets a row open its chat. */
export function ProjectList({
  groups,
  names,
  now,
  seenAt,
  open,
  collapsed,
  onToggle,
}: {
  groups: readonly ProjectGroup[];
  names: ReadonlyMap<string, string>;
  now: number;
  seenAt: number | undefined;
  open: boolean;
  collapsed: ReadonlySet<string>;
  onToggle: (workspace: string) => void;
}) {
  return (
    <Lane kind="list">
      {groups.map((group) => (
        <ProjectSection
          key={group.workspace}
          name={names.get(group.workspace) ?? "Other"}
          sessions={group.sessions}
          now={now}
          seenAt={seenAt}
          open={open}
          collapsed={collapsed.has(group.workspace)}
          onToggle={() => onToggle(group.workspace)}
        />
      ))}
    </Lane>
  );
}

function ProjectSection({
  name,
  sessions,
  now,
  seenAt,
  open,
  collapsed,
  onToggle,
}: {
  name: string;
  sessions: readonly SessionInfo[];
  now: number;
  seenAt: number | undefined;
  open: boolean;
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
              seenAt={seenAt}
              open={open}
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
