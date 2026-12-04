import { css, html } from "react-strict-dom";
import { Inset } from "../ui/layout.tsx";
import { Skeleton } from "../ui/skeleton.tsx";
import { space, radii } from "../ui/theme.ts";

const LINE = 12;

const BUBBLE = 46;

/** A chat's placeholder transcript while its first page loads. */
export function TranscriptSkeleton() {
  return (
    <html.div style={styles.transcript}>
      <Inset start="text" align="end">
        <Skeleton width="72%" height={BUBBLE} radius={radii.bubble} />
      </Inset>
      <Inset>
        <html.div style={styles.lines}>
          <Skeleton width="92%" height={LINE} />
          <Skeleton width="84%" height={LINE} />
          <Skeleton width="52%" height={LINE} />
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
});
