import { css, html } from "react-strict-dom";
import { Inset, useScreenInsets } from "../ui/layout.tsx";
import { SkeletonLine } from "../ui/skeleton.tsx";
import { radii, space, typeScale } from "../ui/theme.ts";
import { transcript } from "./transcript-sizes.ts";
import { Skeleton } from "@nyte-ai/ui/skeleton";

const BUBBLE = typeScale.body.lineHeight + transcript.bubbleBlock * 2;

const ANSWER = ["94%", "88%", "91%", "56%"] as const;

/**
 * A chat's transcript while its first page loads: the person's bubble and an answer's lines, at the
 * transcript's own top inset, entry spacing and columns.
 */
export function TranscriptSkeleton() {
  const { top } = useScreenInsets();

  return (
    <html.div style={[styles.transcript, styles.top(top)]} aria-hidden>
      <html.div style={styles.entry}>
        <Inset start="text" end="composer" align="end">
          <Skeleton variant="block" width="64%" height={BUBBLE} style={styles.bubble} />
        </Inset>
      </html.div>
      <html.div style={styles.entry}>
        <Inset start="composer" end="composer">
          {ANSWER.map((width) => (
            <SkeletonLine key={width} line={typeScale.reading} width={width} />
          ))}
        </Inset>
      </html.div>
    </html.div>
  );
}

const styles = css.create({
  transcript: { display: "flex", flexDirection: "column", flexGrow: 1 },
  top: (top: number) => ({ paddingTop: top }),
  entry: { display: "flex", flexDirection: "column", paddingTop: space.slot },
  bubble: { borderRadius: radii.bubble },
});
