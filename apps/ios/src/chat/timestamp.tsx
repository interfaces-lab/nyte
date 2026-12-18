import { useState } from "react";
import { css, html } from "react-strict-dom";
import { Inset } from "../ui/layout.tsx";
import { transcript } from "./transcript-sizes.ts";
import { Text } from "@nyte-ai/ui/text";

const DAY = 24 * 60 * 60_000;

/** The muted date over a prompt that comes 15 minutes or more after the one before it. */
export function Timestamp({ at }: { at: number }) {
  const now = useState(Date.now)[0];

  return (
    <Inset start="composer" end="composer" align="center">
      <html.div style={styles.timestamp}>
        <Text size="base" tone="secondary" tabular style={styles.text}>
          {dayAndTime(at, now)}
        </Text>
      </html.div>
    </Inset>
  );
}

function dayAndTime(at: number, now: number): string {
  const date = new Date(at);
  const today = new Date(now);
  const time = date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const days = Math.round((startOfDay(today) - startOfDay(date)) / DAY);

  if (days <= 0) return `Today ${time}`;

  if (days === 1) return `Yesterday ${time}`;

  if (days < 7) return `${date.toLocaleDateString(undefined, { weekday: "long" })} ${time}`;

  const day = date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: date.getFullYear() === today.getFullYear() ? undefined : "numeric",
  });

  return `${day}, ${time}`;
}

function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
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
