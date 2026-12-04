import type { SessionInfo } from "@nyte-ai/sdk";
import { css, html } from "react-strict-dom";
import Svg, { Path } from "react-native-svg";
import { formatWholeDuration, mainHead, sessionMark } from "@nyte-ai/plugin/client/presentation";
import {
  SPINNER_DISC,
  SPINNER_EARTHSHINE,
  SPINNER_LIT_FRAMES,
  SPINNER_SIZE,
  SPINNER_STILL_FRAME,
} from "@nyte-ai/ui/spinner-frames";
import { hasRun, liveRun } from "../chat/view-helpers.ts";
import { StateGlyph } from "../ui/glyph.tsx";
import type { State } from "../ui/glyph.tsx";
import { RowContent } from "../ui/list-parts.tsx";
import { Row } from "../ui/row.tsx";
import { glyphs, states, textStyles, textTones, useTheme } from "../ui/theme.ts";
import { formatActivity, rowStatus } from "./sessions.ts";

const UNTITLED = "New chat";

export function sessionState(session: SessionInfo): State {
  switch (sessionMark(session)) {
    case "waiting":
      return "needsYou";
    case "retrying":
      return "retrying";
    case "working":
    case "background":
      return "working";
    case "failed":
      return "failed";
    case "done":
      return hasRun(session) ? "finished" : "neutral";
  }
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
  const state = stopped ? "neutral" : live;
  const status = stopped ? `Last seen ${rowStatus(session).toLowerCase()}` : rowStatus(session);
  const detail = stopped ? seenDetail(seenAt, now) : statusDetail(session, state, now);
  const titled = session.name !== null && session.name !== "";
  const heard = stopped && detail !== undefined ? `${status}, ${detail}` : status;

  return (
    <Row
      {...(open ? { href: `/chat/${session.id}` } : {})}
      label={`${titled ? session.name : UNTITLED}, ${heard}`}
      height="tall"
      last={last}
      leading={stopped ? <StillMoon state={live} /> : <StateGlyph state={state} />}
      title={
        <html.span style={[textStyles.rowTitle, !titled && textTones.secondary, styles.title]}>
          {titled ? session.name : UNTITLED}
        </html.span>
      }
      subtitle={
        <RowContent>
          <html.span style={textTones[state]}>{status}</html.span>
          {detail === undefined ? null : ` \u00B7 ${detail}`}
        </RowContent>
      }
      meta={
        <html.span style={textStyles.meta}>{formatActivity(session.lastActivityAt, now)}</html.span>
      }
      metaAlign="title"
    />
  );
}

function statusDetail(session: SessionInfo, state: State, now: number): string | undefined {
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

function StillMoon({ state }: { state: "working" | "retrying" }) {
  const theme = useTheme();

  return (
    <Svg
      width={glyphs.row}
      height={glyphs.row}
      viewBox={`0 0 ${String(SPINNER_SIZE)} ${String(SPINNER_SIZE)}`}
      fill={theme[state]}
      opacity={states.disabledOpacity}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Path d={SPINNER_DISC} opacity={SPINNER_EARTHSHINE} />
      <Path d={SPINNER_LIT_FRAMES[SPINNER_STILL_FRAME]} />
    </Svg>
  );
}

const styles = css.create({
  title: { lineClamp: 1, textAlign: "start" },
});
