import { BarChart } from "@nyte-ai/ui/chart";
import type { ChartBucket, ChartSeries } from "@nyte-ai/ui/chart";
import { create, props } from "@stylexjs/stylex";

const series = [
  { key: "before", label: "The week before" },
  { key: "this", label: "This week", tint: "blue" },
] satisfies readonly ChartSeries[];

const days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

const before = [41, 52, 38, 60, 47, 12, 9];

const now = [22, 30, 27, 35, 18, 6, 4];

const buckets: readonly ChartBucket[] = [
  ...days.map((day, index) => ({
    key: `before-${day}`,
    label: `${day}, the week before`,
    values: [before[index] ?? 0, 0],
  })),
  ...days.map((day, index) => ({
    key: `this-${day}`,
    label: `${day}, this week`,
    values: [0, now[index] ?? 0],
  })),
];

export function Component() {
  return (
    <div {...props(styles.root)}>
      <BarChart
        label="Commits per day, this week against the week before"
        series={series}
        buckets={buckets}
        format={(value) => `${String(value)} commits`}
        height={88}
      />
    </div>
  );
}

const styles = create({
  root: { width: "100%", maxWidth: 480, minWidth: 0 },
});
