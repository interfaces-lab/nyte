import { Link } from "expo-router";
import { useWindowDimensions } from "react-native";
import { css, html } from "react-strict-dom";
import type { ChatsRow } from "@nyte-ai/sdk/server";
import { formatTimeAgo } from "@nyte-ai/sdk/view";
import type { TaskState } from "@nyte-ai/sdk/view";
import { ACCESSIBILITY_FONT_SCALE, Row } from "../ui/row.tsx";
import { runStateTones } from "../ui/run-state.ts";
import { StatusGlyph } from "../ui/status-glyph.tsx";
import { SwipeActions } from "../ui/swipe-actions.tsx";
import { space, swipeTints, textStyles, textTones, tokens } from "../ui/theme.ts";
import type { SessionActions } from "./session-actions.ts";
import { activityAt, sessionSummary } from "./sessions.ts";
import { Text } from "@nyte-ai/ui/text";

const SUBTITLE_GAP = 2;

export function SessionRow({
  row,
  mark,
  project,
  last,
  now,
  staleSince,
  actions,
}: {
  row: ChatsRow;
  mark: TaskState;
  now: number;
  staleSince: number | undefined;
  actions: SessionActions;
  project?: string;
  last: boolean;
}) {
  const singleLine = useWindowDimensions().fontScale < ACCESSIBILITY_FONT_SCALE && styles.line;
  const { title, state, label: status } = sessionSummary(row, mark, staleSince !== undefined);
  const unread = row.unread === true;
  const plain = state === "working" || state === "finished";
  const ago =
    state === "stale" && staleSince !== undefined ? formatTimeAgo(staleSince, now) : undefined;
  const detail = ago === undefined || ago === "now" ? undefined : ago;
  const trail = [plain ? undefined : status, detail, project].filter(Boolean).join(" \u00B7 ");
  const time = formatTimeAgo(activityAt(row), now);

  return (
    <SwipeActions
      recycledFor={row.id}
      leading={{
        label: row.pinned === true ? "Unpin" : "Pin",
        icon: row.pinned === true ? "pin.slash.fill" : "pin.fill",
        tint: swipeTints.pin,
        ink: swipeTints.pinInk,
        run: () => actions.togglePin(row),
      }}
      trailing={{
        label: row.archived === true ? "Unarchive" : "Archive",
        icon: row.archived === true ? "tray.and.arrow.up.fill" : "archivebox.fill",
        tint: swipeTints.archive,
        ink: swipeTints.archiveInk,
        run: () => actions.toggleArchived(row),
      }}
    >
      <Row
        href={`/chat/${row.id}`}
        menu={sessionMenu(row, actions)}
        onPressIn={() => actions.warm(row)}
        accessibilityLabel={[title, status, unread ? "Unread" : undefined, detail, time, project]
          .filter((part) => part !== undefined)
          .join(", ")}
        size={trail === "" ? "single" : "chat"}
        inset="composer"
        separator={!last}
        leading={<StatusGlyph status={state} size="row" quiet={state === "finished"} />}
        label={
          <html.span
            style={[
              textStyles.listTitle,
              row.title.trim() === "" && textTones.secondaryLabel,
              unread && styles.unread,
              singleLine,
            ]}
          >
            {title}
          </html.span>
        }
        description={
          trail === "" ? undefined : (
            <Text size="base" tone="tertiary" style={[styles.subtitle, singleLine]}>
              <html.span style={plain ? undefined : textTones[runStateTones[state]]}>
                {trail}
              </html.span>
            </Text>
          )
        }
        meta={
          <html.div style={styles.meta}>
            {unread ? <html.div style={styles.dot} /> : null}
            <Text size="sm" tone="tertiary" tabular>
              {time}
            </Text>
          </html.div>
        }
      />
    </SwipeActions>
  );
}

// WARNING: a function, not a component: `Link` keeps only a child whose type is exactly `Link.Menu`.
function sessionMenu(row: ChatsRow, actions: SessionActions) {
  const pinned = row.pinned === true;
  const archived = row.archived === true;

  return (
    <Link.Menu>
      <Link.MenuAction icon={pinned ? "pin.slash" : "pin"} onPress={() => actions.togglePin(row)}>
        {pinned ? "Unpin" : "Pin"}
      </Link.MenuAction>
      <Link.MenuAction icon="pencil" onPress={() => actions.rename(row)}>
        Rename…
      </Link.MenuAction>
      {row.unread === true ? (
        <Link.MenuAction icon="envelope.open" onPress={() => actions.markRead(row)}>
          Mark as Read
        </Link.MenuAction>
      ) : null}
      <Link.MenuAction
        icon={archived ? "tray.and.arrow.up" : "archivebox"}
        onPress={() => actions.toggleArchived(row)}
      >
        {archived ? "Unarchive" : "Archive"}
      </Link.MenuAction>
      <Link.MenuAction icon="trash" destructive onPress={() => actions.remove(row)}>
        Delete…
      </Link.MenuAction>
    </Link.Menu>
  );
}

const styles = css.create({
  line: { lineClamp: 1, textAlign: "start" },
  subtitle: { paddingTop: SUBTITLE_GAP, textAlign: "start" },
  unread: { fontWeight: 600 },
  meta: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    flexShrink: 0,
    gap: space.glyphLabel,
  },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: tokens.link },
});
