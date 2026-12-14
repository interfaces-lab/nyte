import { failureNotice } from "@nyte-ai/sdk/view";
import type { Failure } from "@nyte-ai/sdk/view";
import { Marker } from "@nyte-ai/ui/marker";
import { intent } from "@nyte-ai/ui/surface-theme";
import { props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import { useNowMinute } from "../lib/use-now-minute.ts";
import { transcriptStyles } from "./transcript.stylex.ts";
import { RecoveryAction } from "./turn-recovery.tsx";

/** How a turn's run ended when it didn't complete: what failed and the way out, or that it was stopped. */
export function TurnFailure({ failure }: { readonly failure: Failure }): ReactElement {
  const notice = failureNotice(failure, useNowMinute());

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
    </Marker>
  );
}
