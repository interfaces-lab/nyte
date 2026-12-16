import { control, radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { create, keyframes, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import { conversation } from "../theme/schema.stylex.ts";

const SHOWN_AFTER_MS = 200;

const FADE_IN_MS = 150;

const reveal = keyframes({
  "0%": { opacity: 0 },
  "100%": { opacity: 1 },
});

const pulse = keyframes({
  "0%": { opacity: 0.55 },
  "50%": { opacity: 1 },
  "100%": { opacity: 0.55 },
});

const styles = create({
  shown: {
    animationName: reveal,
    animationDelay: `${SHOWN_AFTER_MS}ms`,
    animationDuration: `${FADE_IN_MS}ms`,
    animationFillMode: "both",
    animationTimingFunction: "ease-out",
  },
  rows: {
    display: "flex",
    flexDirection: "column",
    gap: conversation.turnGap,
    animationName: pulse,
    animationDuration: {
      default: "1.6s",
      "@media (prefers-reduced-motion: reduce)": "0s",
    },
    animationIterationCount: "infinite",
    animationTimingFunction: "ease-in-out",
  },
  turn: { display: "flex", flexDirection: "column", gap: conversation.rowGap },
  card: {
    boxSizing: "border-box",
    height: 58,
    marginTop: space.s2_5,
    borderRadius: radius.card,
    backgroundColor: role.bgMutedTranslucent,
  },
  line: (width: string) => ({
    width,
    height: 12,
    borderRadius: radius.pill,
    backgroundColor: role.bgMutedTranslucent,
  }),
  row: { display: "flex", flexDirection: "column", gap: space.s2_5, paddingBlock: space.s1_5 },
  steps: {
    display: "flex",
    alignItems: "center",
    height: control.heightSm,
    animationName: pulse,
    animationDuration: {
      default: "1.6s",
      "@media (prefers-reduced-motion: reduce)": "0s",
    },
    animationIterationCount: "infinite",
    animationTimingFunction: "ease-in-out",
  },
});

/** The two turns a chat shows in place of its own while it opens. */
export function TranscriptSkeleton(): ReactElement {
  return (
    <div role="status" aria-label="Loading chat" {...props(styles.shown)}>
      <div {...props(styles.rows)}>
        {[
          ["28%", "92%", "84%", "61%"],
          ["36%", "88%", "47%"],
        ].map((lines) => (
          <div key={lines[0]} {...props(styles.turn)}>
            <div {...props(styles.card)} />
            <div {...props(styles.row)}>
              {lines.map((width) => (
                <div key={width} {...props(styles.line(width))} />
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** The room a turn keeps for its steps until they are read: one closed group's height. */
export function StepsPlaceholder(): ReactElement {
  return (
    <div aria-hidden="true" {...props(styles.steps)}>
      <div {...props(styles.line("220px"))} />
    </div>
  );
}
