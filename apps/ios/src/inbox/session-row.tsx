import { Link } from "expo-router";
import { useWindowDimensions } from "react-native";
import { css, html } from "react-strict-dom";
import type { ChatsRow } from "@nyte-ai/sdk/server";
import { formatTimeAgo } from "@nyte-ai/sdk/view";
import type { TaskState } from "@nyte-ai/sdk/view";
import { ACCESSIBILITY_FONT_SCALE, Row } from "../ui/row.tsx";
import { runStateTones } from "../ui/run-state.ts";
import { ProviderTile } from "../ui/provider-tile.tsx";
import { SwipeActions } from "../ui/swipe-actions.tsx";
import { swipeTints, textStyles, textTones } from "../ui/theme.ts";
import type { SessionActions } from "./session-actions.ts";
import { activityAt, sessionSummary } from "./sessions.ts";
import { Text } from "@nyte-ai/ui/text";

const SUBTITLE_GAP = 2;

const STATUS_WEIGHT = 500;

/**
 * A chat in the list, marked by `mark`. Hold for Pin, Rename, Mark as Read, Archive and Delete. On
 * detail screens, where the drawer does not own the horizontal gesture, row swipes also expose Pin
 * and Archive. Its status line
 * ends with `project` when given. A waiting chat keeps its status text and marks the tile.
 */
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
  const quiet = state === "finished";
  const ago =
    state === "stale" && staleSince !== undefined ? formatTimeAgo(staleSince, now) : undefined;
  const detail = ago === undefined || ago === "now" ? undefined : ago;
  const trail = [detail, project].filter(Boolean).join(" \u00B7 ");
  const time = formatTimeAgo(activityAt(row), now);

  return (
    <SwipeActions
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
        accessibilityLabel={[title, status, detail, time, project]
          .filter((part) => part !== undefined)
          .join(", ")}
        size="chat"
        inset="composer"
        separator={!last}
        leading={
          <ProviderTile provider={undefined} status={row.archived === true ? undefined : state} />
        }
        label={
          <html.span
            style={[
              textStyles.listTitle,
              row.title.trim() === "" && textTones.secondaryLabel,
              singleLine,
            ]}
          >
            {title}
          </html.span>
        }
        description={
          <Text size="base" tone="tertiary" style={[styles.subtitle, singleLine]}>
            <html.span
              style={[
                styles.status,
                quiet ? textTones.secondaryLabel : textTones[runStateTones[state]],
              ]}
            >
              {status}
            </html.span>
            {trail === "" ? null : ` \u00B7 ${trail}`}
          </Text>
        }
        meta={
          <Text size="sm" tone="tertiary" tabular style={styles.meta}>
            {time}
          </Text>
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
  status: { fontWeight: STATUS_WEIGHT },
  meta: { flexShrink: 0, textAlign: "end" },
});
