import { Loader } from "@nyte-ai/ui/loader";
import { Marker, MarkerContent, MarkerIcon } from "@nyte-ai/ui/marker";
import { create, keyframes, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import { transcriptStyles } from "./transcript.stylex.ts";

const reveal = keyframes({
  "0%": { opacity: 0 },
  "100%": { opacity: 1 },
});

const styles = create({
  late: {
    animationName: reveal,
    animationDelay: "1s",
    animationDuration: "150ms",
    animationFillMode: "both",
    animationTimingFunction: "ease-out",
  },
});

export function OpeningChat(): ReactElement {
  return (
    <Marker
      role="status"
      aria-label="Loading chat"
      {...props(transcriptStyles.statusMarker, styles.late)}
    >
      <MarkerIcon>
        <Loader />
      </MarkerIcon>
      <MarkerContent>Loading Chat</MarkerContent>
    </Marker>
  );
}
