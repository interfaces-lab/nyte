import { Button } from "@nyte-ai/ui/button";
import { Loader } from "@nyte-ai/ui/loader";
import { Marker, MarkerContent, MarkerIcon } from "@nyte-ai/ui/marker";
import { props } from "@stylexjs/stylex";
import { useRef, useState } from "react";
import type { ReactElement } from "react";
import { useTranscriptControls } from "./transcript-context.ts";
import { transcriptStyles } from "./transcript.stylex.ts";

/** The row of a turn whose oldest steps aren't read yet, which reads the next of them. */
export function EarlierSteps({ load }: { readonly load: () => Promise<void> }): ReactElement {
  const [loading, setLoading] = useState(false);
  const controls = useTranscriptControls();
  const marker = useRef<HTMLDivElement>(null);

  const show = async (): Promise<void> => {
    if (marker.current !== null) controls?.hold(marker.current);
    setLoading(true);
    await load().catch(() => undefined);
    setLoading(false);
  };

  return (
    <Marker ref={marker} role="status" {...props(transcriptStyles.statusMarker)}>
      {loading ? (
        <>
          <MarkerIcon>
            <Loader />
          </MarkerIcon>
          <MarkerContent>Loading Earlier Steps</MarkerContent>
        </>
      ) : (
        <Button variant="ghost" onClick={() => void show()}>
          Show Earlier Steps
        </Button>
      )}
    </Marker>
  );
}
