import { css, html } from "react-strict-dom";
import { Inset } from "../ui/layout.tsx";
import { space, radii } from "../ui/theme.ts";
import { Skeleton } from "@nyte-ai/ui/skeleton";

const BUBBLE = 46;

/** A chat's placeholder transcript while its first page loads. */
export function TranscriptSkeleton() {
  return (
    <html.div style={styles.transcript}>
      <Inset start="text" align="end">
        <Skeleton variant="block" width="72%" height={BUBBLE} style={styles.bubble} />
      </Inset>
      <Inset>
        <html.div style={styles.lines}>
          <Skeleton width="92%" />
          <Skeleton width="84%" />
          <Skeleton width="52%" />
        </html.div>
      </Inset>
    </html.div>
  );
}

const styles = css.create({
  transcript: {
    display: "flex",
    flexDirection: "column",
    gap: space.slot,
    paddingBlock: space.gutter,
    width: "100%",
  },
  lines: { display: "flex", flexDirection: "column", gap: space.slot },
  bubble: { borderRadius: radii.bubble },
});
