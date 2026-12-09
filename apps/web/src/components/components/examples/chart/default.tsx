import { BarChart, Sparkline } from "@nyte-ai/ui/chart";
import type { ChartBucket, ChartSeries } from "@nyte-ai/ui/chart";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { create, props } from "@stylexjs/stylex";

const series = [
  { key: "input", label: "Input", tint: "blue" },
  { key: "output", label: "Output", tint: "purple" },
] satisfies readonly ChartSeries[];

const buckets = [
  { key: "mon", label: "Mon", values: [1200, 400] },
  { key: "tue", label: "Tue", values: [1800, 600] },
  { key: "wed", label: "Wed", values: [900, 300] },
  { key: "thu", label: "Thu", values: [2200, 900] },
  { key: "fri", label: "Fri", values: [1600, 700] },
] satisfies readonly ChartBucket[];

export function Component() {
  return (
    <div {...props(styles.root)}>
      <BarChart
        label="Daily token usage this week"
        series={series}
        buckets={buckets}
        format={(value) => `${value.toLocaleString("en-US")} tokens`}
        height={88}
      />
      <div {...props(styles.foot)}>
        <span>Requests this week: 42</span>
        <Sparkline values={[2, 8, 4, 6, 10, 5, 7]} tint="blue" />
      </div>
    </div>
  );
}

const styles = create({
  root: {
    display: "flex",
    flexDirection: "column",
    gap: space.s4,
    width: "100%",
    maxWidth: 320,
    minWidth: 0,
  },
  foot: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.s3,
    color: role.contentSecondary,
    fontSize: type.fontSm,
    lineHeight: type.leadingSm,
    fontVariantNumeric: "tabular-nums",
  },
});
