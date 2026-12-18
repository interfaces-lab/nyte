import { Skeleton } from "@nyte-ai/ui/skeleton";
import { control, space } from "@nyte-ai/ui/styles/schema.stylex";
import { create, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import { conversation } from "../theme/schema.stylex.ts";

const styles = create({
  rows: { display: "flex", flexDirection: "column", gap: conversation.turnGap },
  turn: { display: "flex", flexDirection: "column", gap: conversation.rowGap },
  card: { marginBlockStart: space.s2_5 },
  row: { display: "flex", flexDirection: "column", gap: space.s2_5, paddingBlock: space.s1_5 },
  steps: { display: "flex", alignItems: "center", height: control.heightSm },
});

/** The two turns a chat shows in place of its own while it opens. */
export function TranscriptSkeleton(): ReactElement {
  return (
    <Skeleton.Group label="Loading chat">
      <div {...props(styles.rows)}>
        {[
          ["28%", "92%", "84%", "61%"],
          ["36%", "88%", "47%"],
        ].map((lines) => (
          <div key={lines[0]} {...props(styles.turn)}>
            <Skeleton variant="block" height={58} xstyle={styles.card} />
            <div {...props(styles.row)}>
              {lines.map((width) => (
                <Skeleton key={width} width={width} />
              ))}
            </div>
          </div>
        ))}
      </div>
    </Skeleton.Group>
  );
}

/** The room a turn keeps for its steps until they are read: one closed group's height. */
export function StepsPlaceholder(): ReactElement {
  return (
    <div aria-hidden="true" {...props(styles.steps)}>
      <Skeleton width={220} />
    </div>
  );
}
