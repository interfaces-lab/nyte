import { failureNotice } from "@nyte-ai/sdk/view";
import type { Failure } from "@nyte-ai/sdk/view";
import { Marker } from "@nyte-ai/ui/marker";
import { intent } from "@nyte-ai/ui/surface-theme";
import { props } from "@stylexjs/stylex";
import type { IdRun } from "@nyte-ai/sdk/server";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import type { ReactElement } from "react";
import { useNowMinute } from "../lib/use-now-minute.ts";
import { transcriptStyles } from "./transcript.stylex.ts";
import { useTranscriptScope } from "./transcript-context.ts";
import { RecoveryAction, RetryButton } from "./turn-recovery.tsx";

export function TurnFailure({
  failure,
  run,
}: {
  readonly failure: Failure;
  readonly run?: IdRun | undefined;
}): ReactElement {
  const recovery = useTranscriptScope()?.recovery;
  const agent = recovery?.model.modelsView?.providers.find(
    (provider) => provider.id === recovery.model.model?.provider,
  )?.name;
  const notice = failureNotice(failure, useNowMinute(), agent);
  const retry =
    failure.class !== "aborted" && failure.class !== "context_window" && run !== undefined
      ? recovery?.retry
      : undefined;

  return (
    <Marker
      role={notice.tone === "danger" ? "alert" : "status"}
      {...props(transcriptStyles.statusMarker, notice.tone === "danger" && intent.danger)}
    >
      {notice.text}
      {notice.recovery !== undefined && (
        <>
          {" "}
          <RecoveryAction recovery={notice.recovery} />
        </>
      )}
      {retry !== undefined && retry.run === run && (
        <>
          {" "}
          <RetryButton go={retry.go} />
        </>
      )}
      {notice.detail !== undefined && (
        <div {...props(text.sm, transcriptStyles.failureDetail)}>{notice.detail}</div>
      )}
    </Marker>
  );
}
