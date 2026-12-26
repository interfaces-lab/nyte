import { Button } from "@nyte-ai/ui/button";
import { Marker } from "@nyte-ai/ui/marker";
import { props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import { transcriptStyles } from "./transcript.stylex.ts";

export function CutShort({ onRetry }: { readonly onRetry: () => void }): ReactElement {
  return (
    <Marker role="status" {...props(transcriptStyles.statusMarker)}>
      Couldn't load the rest.{" "}
      <Button variant="ghost" onClick={onRetry}>
        Try Again
      </Button>
    </Marker>
  );
}
