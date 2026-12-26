import { css, html } from "react-strict-dom";
import { startOfDay, useToday } from "../ui/day-clock.ts";
import { Inset } from "../ui/layout.tsx";
import { transcript } from "./transcript-sizes.ts";
import { Text } from "@nyte-ai/ui/text";

const DAY = 24 * 60 * 60_000;

export function Timestamp({ at }: { at: number }) {
  const today = useToday();

  return (
    <Inset start="composer" end="composer" align="center">
      <html.div style={styles.timestamp}>
        <Text size="base" tone="secondary" tabular style={styles.text}>
          {dayAndTime(at, today)}
        </Text>
      </html.div>
    </Inset>
  );
}

function dayAndTime(at: number, today: number): string {
  const date = new Date(at);
  const time = date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const days = Math.round((today - startOfDay(at)) / DAY);

  if (days <= 0) return `Today ${time}`;

  if (days === 1) return `Yesterday ${time}`;

  if (days < 7) return `${date.toLocaleDateString(undefined, { weekday: "long" })} ${time}`;

  const day = date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: date.getFullYear() === new Date(today).getFullYear() ? undefined : "numeric",
  });

  return `${day}, ${time}`;
}

const styles = css.create({
  timestamp: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    minHeight: transcript.timestamp,
  },
  text: { margin: 0, textAlign: "center" },
});
