import { css, html } from "react-strict-dom";
import { space } from "../ui/theme.ts";
import { AgentLink } from "./agent-link.tsx";
import { AnswerText, RelayedMessage } from "./answer-text.tsx";
import { CanvasCard } from "./canvas-card.tsx";
import { Marker } from "./marker.tsx";
import { ParentMessage } from "./parent-message.tsx";
import { SummaryLine } from "./summary-line.tsx";
import { Timestamp } from "./timestamp.tsx";
import type { TranscriptRow } from "./transcript.ts";
import { UserMessage } from "./user-message.tsx";
import { WorkLine } from "./work-line.tsx";

/** One transcript row. An answer sits close under the work line that produced it. */
export function TranscriptEntry({ row, afterWork }: { row: TranscriptRow; afterWork: boolean }) {
  return (
    <html.div style={[styles.entry, afterWork && row.kind === "answer" && styles.underWork]}>
      <EntryContent row={row} />
    </html.div>
  );
}

function EntryContent({ row }: { row: TranscriptRow }) {
  switch (row.kind) {
    case "time":
      return <Timestamp at={row.at} />;
    case "user":
      return <UserMessage row={row} />;
    case "parent":
      return <ParentMessage text={row.text} />;
    case "relayed":
      return <RelayedMessage from={row.from} text={row.text} />;
    case "answer":
      return <AnswerText text={row.text} streaming={row.streaming} />;
    case "work":
      return <WorkLine row={row} />;
    case "agent":
      return <AgentLink row={row} />;
    case "canvas":
      return <CanvasCard row={row} />;
    case "summary":
      return <SummaryLine text={row.text} />;
    case "marker":
      return <Marker>{row.text}</Marker>;
    default: {
      const exhaustive: never = row;

      return exhaustive;
    }
  }
}

const styles = css.create({
  entry: { display: "flex", flexDirection: "column", paddingTop: space.slot },
  underWork: { paddingTop: 0 },
});
