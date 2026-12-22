import { Collapsible } from "@nyte-ai/ui/collapsible";
import { Marker, MarkerContent } from "@nyte-ai/ui/marker";
import { props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import { disclosureStyles } from "../shared/disclosure.stylex.ts";
import { Prose } from "../shared/prose.tsx";
import { activityStyles } from "./shimmer.stylex.ts";
import { transcriptStyles } from "./transcript.stylex.ts";

/** The row a chat shows while its context is being summarized. */
export function CompactingMarker(): ReactElement {
  return (
    <Marker role="status" {...props(transcriptStyles.retryingMarker)}>
      <MarkerContent {...props(activityStyles.shimmer, transcriptStyles.markerText)}>
        Summarizing chat context…
      </MarkerContent>
    </Marker>
  );
}

/** Where the chat's context was summarized, opening to the summary. */
export function CompactionMarker({ summary }: { readonly summary: string }): ReactElement {
  return (
    <Collapsible.Root xstyle={disclosureStyles.root}>
      <Collapsible.Trigger xstyle={disclosureStyles.toggle}>
        Chat context summarized
        <Collapsible.Chevron />
      </Collapsible.Trigger>
      <Collapsible.Panel xstyle={disclosureStyles.body}>
        <Prose markdown={summary} />
      </Collapsible.Panel>
    </Collapsible.Root>
  );
}
