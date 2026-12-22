import { create, props } from "@stylexjs/stylex";
import { useEffect, useState } from "react";
import type { ReactElement } from "react";
import type { ChatsRetry } from "@nyte-ai/sdk/server";
import { Marker, MarkerContent } from "@nyte-ai/ui/marker";
import { activityStyles } from "./shimmer.stylex.ts";
import {
  PLANNING_DELAY_MS,
  QUIET_WRITING_MS,
  SLOW_PLANNING_MS,
  usePlanningTime,
} from "./planning-time.ts";
import { stepGroupStyles } from "./steps/group.stylex.ts";
import { transcriptStyles } from "./transcript.stylex.ts";
import { MorphText } from "../shared/morph-text.tsx";
import { PLANNING_LABEL } from "@nyte-ai/sdk/view";
import type { LiveRowFacts } from "@nyte-ai/sdk/view";

export const liveTurnStyles = create({ waiting: { visibility: "hidden" } });

export function LiveTurn({ live }: { live: LiveRowFacts }): ReactElement {
  const planningMs = usePlanningTime(live.planning, live.newest);
  const quietMs = live.grouped
    ? SLOW_PLANNING_MS
    : live.writing
      ? QUIET_WRITING_MS
      : PLANNING_DELAY_MS;
  const planning = planningMs < SLOW_PLANNING_MS ? PLANNING_LABEL : "Taking longer than expected…";
  const label = live.waiting ?? (planningMs < quietMs ? undefined : planning);

  return (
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
      <MarkerContent {...props(activityStyles.shimmer, transcriptStyles.markerText)}>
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
