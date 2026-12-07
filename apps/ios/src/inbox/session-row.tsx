import { createContext, use } from "react";
import { Link } from "expo-router";
import { css, html } from "react-strict-dom";
import type { SessionInfo } from "@nyte-ai/sdk";
import { formatWholeDuration, mainHead, sessionMark } from "@nyte-ai/plugin/client/presentation";
import { liveRun } from "../chat/view-helpers.ts";
import { useHost } from "../computers/host-context.tsx";
import { warmChat } from "../computers/live.ts";
import { Row } from "../ui/row.tsx";
import { runStateTones } from "../ui/run-state.ts";
import type { RunState } from "../ui/run-state.ts";
import { ProviderTile } from "../ui/provider-tile.tsx";
import { SwipeActions } from "../ui/swipe-actions.tsx";
import { useSelectedChat } from "../workspace/pane.ts";
import { swipeTints, textStyles, textTones } from "../ui/theme.ts";
import type { SessionActions } from "./session-actions.ts";
import { formatActivity, rowStatus, sessionState } from "./sessions.ts";
import { sessionProvider } from "./session-provider.ts";

const UNTITLED = "New chat";

const SUBTITLE_GAP = 2;

const STATUS_WEIGHT = 500;

/** What every Inbox row reads: the time, since when the rows are stale, and the swipe and long-press actions. */
export interface SessionRowScope {
  readonly now: number;
  /** Set while the host isn't live: work last seen running then reads as last seen, not as running. */
  readonly staleSince: number | undefined;
  readonly actions: SessionActions;
}

export const SessionRowContext = createContext<SessionRowScope | undefined>(undefined);

/**
 * One chat in a card of chats. It always opens, live or saved. Swiping right pins it and swiping
 * left archives it, or brings an archived one back; long-pressing it offers the same and Rename.
 * Beside the chat it opened, in a wide window, it shows as selected. Its status line ends with
 * `project` when given. Finished and new chats stay grey, so colour marks only what wants
 * attention, and a chat waiting on the person is washed in its colour.
 */
export function SessionRow({
  session,
  project,
  last,
}: {
  session: SessionInfo;
  project?: string;
  last: boolean;
}) {
  const { client, store } = useHost();
  const scope = use(SessionRowContext);
  const selected = useSelectedChat() === session.id;

  if (scope === undefined) throw new Error("SessionRow needs a SessionRowContext.");
  const provider = sessionProvider({ session, client, store });
  const state = sessionState(session);
  const running = state === "working" || state === "retrying";
  const staleSince = running ? scope.staleSince : undefined;
  const shownState = staleSince === undefined ? state : "stale";

  const status =
    staleSince === undefined ? rowStatus(session) : `Last seen ${rowStatus(session).toLowerCase()}`;

  const detail =
    staleSince === undefined
      ? statusDetail(session, state, scope.now)
      : lastSeenDetail(staleSince, scope.now);

  const titled = session.name !== null && session.name !== "";
  const title = titled ? session.name : UNTITLED;
  const quiet = shownState === "finished" || shownState === "neutral";
  const trail = [detail, project]
    .filter((part) => part !== undefined && part !== "")
    .join(" \u00B7 ");

  const actions = scope.actions;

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
        accessibilityLabel={[title, status, detail, project]
          .filter((part) => part !== undefined)
          .join(", ")}
        height="chat"
        separator={!last}
        selected={selected}
        attention={shownState === "needsYou"}
        leading={<ProviderTile provider={provider} status={shownState} />}
        title={
          <html.span
            style={[textStyles.listTitle, !titled && textTones.secondaryLabel, styles.line]}
          >
            {title}
          </html.span>
        }
        subtitle={
          <html.span style={[textStyles.listDetail, styles.subtitle]}>
            <html.span
              style={[
                styles.status,
                quiet ? textTones.secondaryLabel : textTones[runStateTones[shownState]],
              ]}
            >
              {status}
            </html.span>
            {trail === "" ? null : ` \u00B7 ${trail}`}
          </html.span>
        }
        meta={
          <html.span style={textStyles.stamp}>
            {formatActivity(session.lastActivityAt, scope.now)}
          </html.span>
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

function statusDetail(session: SessionInfo, state: RunState, now: number): string | undefined {
  switch (state) {
    case "neutral":
      return "No messages yet";
    case "failed":
      return failureMessage(session);
    case "working":
    case "retrying":
      return runClock(session, now);
    case "needsYou":
    case "finished":
    case "stale":
      return undefined;
    default: {
      const exhaustive: never = state;

      return exhaustive;
    }
  }
}

function failureMessage(session: SessionInfo): string | undefined {
  const execution = mainHead(session)?.execution;

  if (execution?.kind !== "idle" || execution.lastRun?.end.kind !== "failed") return undefined;

  return execution.lastRun.end.failure.message.replaceAll(/\s+/g, " ").trim();
}

function runClock(session: SessionInfo, now: number): string | undefined {
  const run = liveRun(session);
  const mark = sessionMark(session);

  if (run === undefined || (mark !== "working" && mark !== "retrying")) return undefined;
  const clock = formatWholeDuration(now - run.startedAt);
  const execution = mainHead(session)?.execution;

  return execution?.kind === "retrying" ? `${clock} \u00B7 ${execution.reason}` : clock;
}

function lastSeenDetail(staleSince: number, now: number): string | undefined {
  const ago = formatActivity(staleSince, now);

  return ago === "Now" ? undefined : ago;
}

const styles = css.create({
  line: { lineClamp: 1, textAlign: "start" },
  subtitle: { paddingTop: SUBTITLE_GAP, lineClamp: 1, textAlign: "start" },
  status: { fontWeight: STATUS_WEIGHT },
});
