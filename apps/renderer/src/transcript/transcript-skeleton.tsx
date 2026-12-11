import { create, keyframes, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import { radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { conversation } from "../theme/schema.stylex.ts";
import { useTranscriptScope } from "./transcript-context.tsx";

const pulse = keyframes({
  "0%": { opacity: 0.55 },
  "50%": { opacity: 1 },
  "100%": { opacity: 0.55 },
});

const styles = create({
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
});

export function TranscriptSkeleton(): ReactElement {
  const chatId = useTranscriptScope()?.chatId;

  useMountEffect(() => {
    if (typeof performance !== "undefined" && typeof performance.mark === "function") {
      performance.mark("nyte:skeleton-shown", { detail: chatId });
    }

    return () => {
      if (typeof performance !== "undefined" && typeof performance.mark === "function") {
        performance.mark("nyte:skeleton-removed", { detail: chatId });
      }
    };
  });

  return (
    <div role="status" aria-label="Loading chat" {...props(styles.rows)}>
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
  );
}
