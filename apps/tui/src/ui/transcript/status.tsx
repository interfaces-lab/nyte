import { formatDuration, retryLabel, secondsUntil, workedFor } from "@nyte-ai/sdk/view";
import type { JSX } from "@opentui/solid";
import { createMemo, Show } from "solid-js";
import type { Accessor } from "solid-js";
import { useApp, useClock } from "../../app/context.tsx";
import {
  ACTIVITY_THINKING_LABEL,
  ACTIVITY_WORKED_LABEL,
  GLYPHS,
  WORKING_LABEL,
} from "../../lib/constants.ts";
import type { CliTheme } from "../../lib/theme.ts";
import type { TurnStatus } from "../../model/transcript.ts";
import { Hints } from "../chrome/hints.tsx";
import { Spinner } from "../chrome/spinner.tsx";

interface Line {
  readonly text: string;
  readonly color: string;
  readonly spinner: string | null;
}

const CLOCK_INTERVAL_MS = 1000;

export function statusLine(status: TurnStatus, theme: CliTheme, now: number): Line {
  switch (status.kind) {
    case "working":
      return {
        text: ` ${status.activity ?? WORKING_LABEL} · ${formatDuration(now - status.startedAt)}`,
        color: theme.dim,
        spinner: theme.running,
      };
    case "retrying":
      return {
        text: ` ${retryLabel(status.retry, secondsUntil(status.retry.until, now))}`,
        color: theme.dim,
        spinner: theme.running,
      };
    case "thinking":
      return {
        text: `${ACTIVITY_THINKING_LABEL} ${formatDuration(now - status.startedAt)}`,
        color: theme.thinking,
        spinner: theme.thinking,
      };
    case "waiting":
      return {
        text: `${GLYPHS.bullet} ${status.label}`,
        color: theme.warning,
        spinner: null,
      };
    case "settled": {
      if (status.failure !== null) {
        return status.stopped
          ? { text: `${GLYPHS.cross} ${status.failure}`, color: theme.dim, spinner: null }
          : { text: `${GLYPHS.cross} ${status.failure}`, color: theme.error, spinner: null };
      }

      return {
        text: status.durationMs === null ? ACTIVITY_WORKED_LABEL : workedFor(status.durationMs),
        color: theme.dim,
        spinner: null,
      };
    }

    default: {
      const _exhaustive: never = status;

      return _exhaustive;
    }
  }
}

export function TurnStatusRow(props: {
  readonly status: TurnStatus;
  readonly turn: string;
}): JSX.Element {
  const { theme } = useApp();
  const now = useClock(CLOCK_INTERVAL_MS);
  const line = createMemo(() => statusLine(props.status, theme(), now()));

  return (
    <box id={`status:${props.turn}`} flexDirection="row" width="100%" height={1} flexShrink={0}>
      <Show when={line().spinner}>{(color: Accessor<string>) => <Spinner color={color()} />}</Show>
      <text fg={line().color} wrapMode="none" truncate selectable={false} flexGrow={1}>
        {line().text}
      </text>
      <Show when={line().spinner}>
        <Hints hints={[{ keycap: "esc", label: "stop" }]} />
      </Show>
    </box>
  );
}
