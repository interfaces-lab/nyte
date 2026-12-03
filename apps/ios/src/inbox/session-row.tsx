import type { SessionInfo } from "@nyte-ai/sdk";
import { css, html } from "react-strict-dom";
import { formatWholeDuration, mainHead, sessionMark } from "@nyte-ai/plugin/client/presentation";
import { hasRun, liveRun } from "../chat/view-helpers.ts";
import { StateGlyph } from "../ui/glyph.tsx";
import type { State } from "../ui/glyph.tsx";
import { RowContent } from "../ui/list-parts.tsx";
import { Row } from "../ui/row.tsx";
import { textStyles, textTones } from "../ui/theme.ts";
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

export function SessionRow({
  session,
  now,
  last = false,
}: {
  session: SessionInfo;
  now: number;
  last?: boolean;
}) {
  const state = sessionState(session);
  const status = rowStatus(session);
  const detail = statusDetail(session, state, now);
  const titled = session.name !== null && session.name !== "";

  return (
    <Row
      href={`/chat/${session.id}`}
      label={`${titled ? session.name : UNTITLED}, ${status}`}
      height="tall"
      last={last}
      leading={<StateGlyph state={state} />}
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

const styles = css.create({
  title: { lineClamp: 1, textAlign: "start" },
});
