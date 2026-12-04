import type { SessionInfo } from "@nyte-ai/sdk";
import { css, html } from "react-strict-dom";
import { formatWholeDuration, mainHead, sessionMark } from "@nyte-ai/plugin/client/presentation";
import { hasRun, liveRun } from "../chat/view-helpers.ts";
import { Row } from "../ui/row.tsx";
import { runState, runStateTones, StatusGlyph } from "../ui/status-glyph.tsx";
import type { RunState } from "../ui/status-glyph.tsx";
import { textStyles, textTones } from "../ui/theme.ts";
import { formatActivity, rowStatus } from "./sessions.ts";

const UNTITLED = "New chat";

const SUBTITLE_GAP = 2;

export function sessionState(session: SessionInfo): RunState {
  const mark = sessionMark(session);

  return mark === "done" && !hasRun(session) ? "neutral" : runState(mark);
}

/**
 * One chat in the Inbox. `seenAt` is set while the Inbox isn't live: a chat that was working then
 * stops its moon and says when it was last seen working, instead of claiming it still is.
 */
export function SessionRow({
  session,
  now,
  seenAt,
  open = true,
  last = false,
}: {
  session: SessionInfo;
  now: number;
  seenAt: number | undefined;
  open?: boolean;
  last?: boolean;
}) {
  const live = sessionState(session);
  const stopped = seenAt !== undefined && (live === "working" || live === "retrying");
  const state = stopped ? "stale" : live;
  const status = stopped ? `Last seen ${rowStatus(session).toLowerCase()}` : rowStatus(session);
  const detail = stopped ? seenDetail(seenAt, now) : statusDetail(session, state, now);
  const titled = session.name !== null && session.name !== "";
  const heard = stopped && detail !== undefined ? `${status}, ${detail}` : status;

  return (
    <Row
      {...(open ? { href: `/chat/${session.id}` } : {})}
      accessibilityLabel={`${titled ? session.name : UNTITLED}, ${heard}`}
      height="tall"
      separator={!last}
      leading={<StatusGlyph status={state} />}
      title={
        <html.span style={[textStyles.rowTitle, !titled && textTones.secondaryLabel, styles.title]}>
          {titled ? session.name : UNTITLED}
        </html.span>
      }
      subtitle={
        <html.span style={[textStyles.content, textTones.secondaryLabel, styles.subtitle]}>
          <html.span style={textTones[runStateTones[state]]}>{status}</html.span>
          {detail === undefined ? null : ` \u00B7 ${detail}`}
        </html.span>
      }
      meta={
        <html.span style={textStyles.meta}>{formatActivity(session.lastActivityAt, now)}</html.span>
      }
    />
  );
}

function statusDetail(session: SessionInfo, state: RunState, now: number): string | undefined {
  if (state === "neutral") return "No messages yet";
  const execution = mainHead(session)?.execution;

  if (state === "failed") {
    return execution?.kind === "idle" && execution.lastRun?.end.kind === "failed"
      ? execution.lastRun.end.failure.message.replaceAll(/\s+/g, " ").trim()
      : undefined;
  }

  const run = liveRun(session);
  const mark = sessionMark(session);

  if (run === undefined || (mark !== "working" && mark !== "retrying")) return undefined;
  const clock = formatWholeDuration(now - run.startedAt);

  return execution?.kind === "retrying" ? `${clock} \u00B7 ${execution.reason}` : clock;
}

function seenDetail(seenAt: number, now: number): string | undefined {
  const ago = formatActivity(seenAt, now);

  return ago === "Now" ? undefined : ago;
}

const styles = css.create({
  title: { lineClamp: 1, textAlign: "start" },
  subtitle: { paddingTop: SUBTITLE_GAP, lineClamp: 1, textAlign: "start" },
});
