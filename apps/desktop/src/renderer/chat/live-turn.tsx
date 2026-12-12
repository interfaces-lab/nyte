import { create, props } from "@stylexjs/stylex";
import { useEffect, useState } from "react";
import type { ReactElement } from "react";
import type { ChatsRetry, ChatsWaiting } from "@nyte-ai/sdk/server";
import { Marker, MarkerContent } from "@nyte-ai/ui/marker";
import { conversation } from "../theme/schema.stylex.ts";
import { activityStyles } from "./shimmer.stylex.ts";
import { usePlanningTime } from "./planning-time.ts";
import { stepGroupStyles } from "./steps/group.stylex.ts";
import { transcriptStyles } from "./transcript.stylex.ts";
import { MorphText } from "../shared/morph-text.tsx";
import { PLANNING_LABEL, planningLabel, SLOW_PLANNING_MS } from "./tools/tool-words.ts";

export const liveTurnStyles = create({
  root: {
    display: "flex",
    flexDirection: "column",
    gap: conversation.rowGap,
    width: "100%",
    minWidth: 0,
  },
  waiting: { visibility: "hidden" },
});

export type LiveRowState = "idle" | "planning" | "grouped";

/** NEW GLUE standing in for the old `LiveRowFacts`: the run's waiting reason replaces `awaiting`. */
export interface LiveRowFacts {
  readonly state: LiveRowState;
  readonly planning: boolean;
  readonly newest: string | undefined;
  readonly thought: string | undefined;
  readonly waiting: string | undefined;
}

/**
 * NEW GLUE standing in for the old `useAwaitLabel`: what the run says it waits on, as the live row
 * reads it. A subagent whose delegate call is still running shows in its agents row instead.
 */
export function waitingLabel(
  waiting: ChatsWaiting | undefined,
  shown: ReadonlySet<string>,
): string | undefined {
  switch (waiting?.on) {
    case "owner":
      return "Waiting for your answer";
    case "subagent":
      return waiting.chat !== undefined && shown.has(waiting.chat)
        ? undefined
        : `Waiting on ${waiting.title ?? "subagent"}`;
    case undefined:
      return undefined;
  }
}

export function LiveTurn({ live }: { live: LiveRowFacts }): ReactElement | null {
  if (live.state === "idle") return null;

  return <PlanningLine live={live} />;
}

function PlanningLine({ live }: { live: LiveRowFacts }): ReactElement {
  const planningMs = usePlanningTime(live.planning, live.newest);
  const waiting = live.waiting;

  const label =
    live.thought ??
    waiting ??
    (live.planning && (live.state !== "grouped" || planningMs >= SLOW_PLANNING_MS)
      ? planningLabel(planningMs)
      : undefined);

  return (
    <div {...props(liveTurnStyles.root)}>
      <div aria-busy {...props(stepGroupStyles.root, stepGroupStyles.status)}>
        <span
          {...props(
            stepGroupStyles.verb,
            label === undefined ? liveTurnStyles.waiting : activityStyles.shimmer,
          )}
        >
          <MorphText text={label ?? PLANNING_LABEL} />
        </span>
      </div>
    </div>
  );
}

/**
 * The old timeline's retry row: "Retrying…" with the provider's reason as its title, and now the
 * seconds left and the attempt that comes next while the server says when it starts.
 */
export function RetryMarker({ retry }: { readonly retry: ChatsRetry }): ReactElement {
  const left = useSecondsUntil(Date.parse(retry.until));

  return (
    <Marker role="status" title={retry.reason} {...props(transcriptStyles.retryingMarker)}>
      <MarkerContent {...props(transcriptStyles.shimmerText)}>
        {left > 0
          ? `Retrying in ${String(left)} s · attempt ${String(retry.attempt + 1)}`
          : "Retrying…"}
      </MarkerContent>
    </Marker>
  );
}

function useSecondsUntil(at: number): number {
  const [now, setNow] = useState(() => Date.now());
  const left = Number.isFinite(at) ? Math.max(0, Math.ceil((at - now) / 1000)) : 0;

  // oxlint-disable-next-line nyte-code/no-direct-effect -- ticks the retry countdown each time its whole seconds change
  useEffect(() => {
    if (left === 0) return undefined;
    const timer = window.setTimeout(
      () => setNow(Date.now()),
      Math.max(1, at - now - (left - 1) * 1000),
    );

    return () => window.clearTimeout(timer);
  }, [at, now, left]);

  return left;
}
