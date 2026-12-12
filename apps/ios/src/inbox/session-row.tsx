import { useMMKVString } from "react-native-mmkv";
import { Link } from "expo-router";
import { css, html } from "react-strict-dom";
import type { SessionInfo } from "@nyte-ai/sdk";
import { formatWholeDuration, mainHead } from "@nyte-ai/plugin/client/presentation";
import { MAIN_HEAD } from "../chat/use-chat-view.ts";
import { liveRun } from "../chat/view-helpers.ts";
import { useHost } from "../computers/host-context.tsx";
import { cachedChatView, warmChat } from "../computers/live.ts";
import { transcriptKey } from "../store/transcripts.ts";
import { Glyph } from "../ui/glyph.tsx";
import { Row } from "../ui/row.tsx";
import { runStateTones } from "../ui/run-state.ts";
import { ProviderTile } from "../ui/provider-tile.tsx";
import { SwipeActions } from "../ui/swipe-actions.tsx";
import { useSelectedChat } from "../workspace/pane.ts";
import { space, swipeTints, textStyles, textTones, useTheme } from "../ui/theme.ts";
import type { SessionActions } from "./session-actions.ts";
import { formatActivity, sessionSummary } from "./sessions.ts";
import { sessionProvider } from "./session-provider.ts";

const SUBTITLE_GAP = 2;

const STATUS_WEIGHT = 500;

/**
 * A live or saved chat. Hold for Pin, Rename and Archive. On detail screens, where the
 * drawer does not own the horizontal gesture, row swipes also expose Pin and Archive.
 * Beside the chat it opened, in a wide window, it shows as selected. Its status line ends with
 * `project` when given. A waiting chat keeps its status text and marks the provider icon.
 */
export function SessionRow({
  session,
  project,
  last,
  now,
  staleSince,
  actions,
}: {
  now: number;
  staleSince: number | undefined;
  actions: SessionActions;
  session: SessionInfo;
  project?: string;
  last: boolean;
}) {
  const { client, store } = useHost();
  const theme = useTheme();
  const selected = useSelectedChat() === session.id;
  const savedText = useMMKVString(transcriptKey(session.id, MAIN_HEAD), store.data)[0];

  const hostOnly =
    staleSince !== undefined &&
    savedText === undefined &&
    cachedChatView(client, session.id, MAIN_HEAD) === undefined;
  const provider = sessionProvider({ session, client, store });
  const { title, state, label: status } = sessionSummary(session, staleSince !== undefined);
  const quiet = state === "finished" || state === "neutral";
  const run = state === "working" || state === "retrying" ? liveRun(session) : undefined;
  const time = run && formatWholeDuration(now - run.startedAt);
  const execution = mainHead(session)?.execution;
  let detail: string | undefined;
  if (state === "neutral") detail = "No messages yet";
  else if (state === "stale" && staleSince !== undefined) {
    const ago = formatActivity(staleSince, now);
    if (ago !== "Now") detail = ago;
  } else if (execution?.kind === "retrying") detail = execution.reason;
  else if (
    state === "failed" &&
    execution?.kind === "idle" &&
    execution.lastRun?.end.kind === "failed"
  ) {
    detail = execution.lastRun.end.failure.message.replaceAll(/\s+/g, " ").trim();
  }
  const trail = [detail, project].filter(Boolean).join(" \u00B7 ");

  return (
    <SwipeActions
      leading={{
        label: session.pinned ? "Unpin" : "Pin",
        icon: session.pinned ? "pin.slash.fill" : "pin.fill",
        tint: swipeTints.pin,
        ink: swipeTints.pinInk,
        run: () => actions.togglePin(session),
      }}
      trailing={{
        label: session.archived ? "Unarchive" : "Archive",
        icon: session.archived ? "tray.and.arrow.up.fill" : "archivebox.fill",
        tint: swipeTints.archive,
        ink: swipeTints.archiveInk,
        run: () => actions.toggleArchived(session),
      }}
    >
      <Row
        href={`/chat/${session.id}`}
        onPressIn={() => warmChat(client, session.id)}
        menu={sessionMenu(session, actions)}
        accessibilityLabel={[title, status, detail, time, project]
          .filter((part) => part !== undefined)
          .join(", ")}
        height="chat"
        separator={!last}
        selected={selected}
        leading={
          <ProviderTile
            provider={provider}
            status={session.archived ? undefined : state}
            ring={selected ? theme.buttonFill : undefined}
          />
        }
        title={
          <html.span
            style={[textStyles.listTitle, !session.name && textTones.secondaryLabel, styles.line]}
          >
            {title}
          </html.span>
        }
        subtitle={
          <html.span style={[textStyles.listDetail, styles.subtitle]}>
            <html.span
              style={[
                styles.status,
                quiet ? textTones.secondaryLabel : textTones[runStateTones[state]],
              ]}
            >
              {status}
            </html.span>
            {trail === "" ? null : ` \u00B7 ${trail}`}
          </html.span>
        }
        meta={
          <html.div style={styles.meta}>
            <html.span style={textStyles.stamp}>
              {time ?? formatActivity(session.lastActivityAt, now)}
            </html.span>
            {hostOnly ? (
              <html.div style={styles.hostTag}>
                <Glyph name="icloud.slash" size="chevron" tone="tertiaryLabel" />
                <html.span style={textStyles.stamp}>On Mac</html.span>
              </html.div>
            ) : null}
          </html.div>
        }
      />
    </SwipeActions>
  );
}

// WARNING: a function, not a component: `Link` keeps only a child whose type is exactly `Link.Menu`.
function sessionMenu(session: SessionInfo, actions: SessionActions) {
  return (
    <Link.Menu>
      <Link.MenuAction
        icon={session.pinned ? "pin.slash" : "pin"}
        onPress={() => actions.togglePin(session)}
      >
        {session.pinned ? "Unpin" : "Pin"}
      </Link.MenuAction>
      <Link.MenuAction icon="pencil" onPress={() => actions.rename(session)}>
        Rename…
      </Link.MenuAction>
      <Link.MenuAction
        icon={session.archived ? "tray.and.arrow.up" : "archivebox"}
        onPress={() => actions.toggleArchived(session)}
      >
        {session.archived ? "Unarchive" : "Archive"}
      </Link.MenuAction>
    </Link.Menu>
  );
}

const styles = css.create({
  line: { lineClamp: 1, textAlign: "start" },
  subtitle: { paddingTop: SUBTITLE_GAP, lineClamp: 1, textAlign: "start" },
  status: { fontWeight: STATUS_WEIGHT },
  meta: {
    display: "flex",
    flexDirection: "column",
    flexShrink: 0,
    alignItems: "flex-end",
    gap: SUBTITLE_GAP,
  },
  hostTag: { display: "flex", flexDirection: "row", alignItems: "center", gap: space.tight },
});
