import { create, props } from "@stylexjs/stylex";
import { Bar, BarChart as Bars, Tooltip, XAxis, YAxis } from "recharts";
import type { TooltipContentProps, XAxisTickContentProps } from "recharts";
import type { CSSProperties, ReactElement } from "react";

import { radius, space } from "./styles/schema.stylex.ts";
import { mergeStyleProps } from "./style.ts";
import type { Restyle } from "./styles/contracts.ts";
import { surfaceTheme } from "./surface-theme.ts";
import type { Tint } from "./surface-theme.ts";
import { text } from "./styles/text.stylex.ts";
import { role, shadow, type } from "./styles/vars.stylex.ts";

const styles = create({
  root: { display: "flex", flexDirection: "column", gap: space.s1_5, minWidth: 0 },
  plot: (height: number) => ({ height, minWidth: 0 }),
  frame: { width: "100%", height: "100%" },
  keys: (buckets: number) => ({
    display: "grid",
    gridTemplateColumns: `repeat(${String(buckets)}, minmax(0, 1fr))`,
    color: role.contentSecondary,
  }),
  key: (from: number, to: number) => ({
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    columnGap: space.s3,
    gridColumn: `${String(from + 1)} / ${String(to + 1)}`,
    minWidth: 0,
    paddingInlineEnd: space.s2,
  }),
  keyItem: { display: "flex", alignItems: "center", gap: space.s1_5, minWidth: 0 },
  tip: {
    display: "flex",
    flexDirection: "column",
    gap: space.s0_5,
    paddingBlock: space.s1_5,
    paddingInline: space.s2,
    borderRadius: radius.control,
    backgroundColor: role.bgElevated,
    boxShadow: shadow.shadowMdOutline,
    color: role.contentPrimary,
    fontFamily: type.fontSans,
    fontVariantNumeric: "tabular-nums",
    whiteSpace: "nowrap",
  },
  tipTitle: { color: role.contentSecondary },
  tipRow: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: space.s4 },
  tipKey: { display: "flex", alignItems: "center", gap: space.s1_5 },
  tipTotal: { fontWeight: type.weightMedium },
  swatch: {
    flexShrink: 0,
    width: 8,
    height: 8,
    borderRadius: 2,
    backgroundColor: role.chartSeries,
  },
  swatchQuiet: { backgroundColor: role.fillPrimary },
  spark: { display: "block", flexShrink: 0, color: role.contentSecondary },
  sparkTinted: { color: role.chartSeries },
  sparkSvg: { display: "block", overflow: "visible" },
});

const BAR_TEXT = {
  fontFamily: type.fontSans,
  fontSize: type.fontXs,
  fill: role.contentSecondary,
  fontVariantNumeric: "tabular-nums",
} as const;

const BAR_GAP_EACH_SIDE = "13.5%";

const AXIS_HEIGHT = 20;

const TICK_GAP = 12;

const NO_MARGIN = { top: 0, right: 0, bottom: 0, left: 0 };

/** One layer of a {@linkcode BarChart}'s stacked bars. */
export interface ChartSeries {
  readonly key: string;
  /** Names the series above the bars and in the readout. */
  readonly label: string;
  /**
   * The series' hue. Leave it off for a series that gives context rather than the answer, such as
   * the period a range is compared against: it draws in a quiet neutral fill.
   */
  readonly tint?: Tint | undefined;
}

/** One bar of a {@linkcode BarChart}, such as a day, with one value per series. */
export interface ChartBucket {
  /** Identifies the bucket. It must be unique among the chart's buckets. */
  readonly key: string;
  /** The text on the axis and at the top of the readout, such as "Mon". */
  readonly label: string;
  /** One number per series, in the order of `series`. A missing value counts as zero. */
  readonly values: readonly number[];
}

/** What a {@linkcode BarChart} plots and how it labels it. */
export interface BarChartProps {
  /** What the chart shows and over what period. It is the chart's accessible name. */
  readonly label: string;
  /** With two or more, each series is named above the first bar it appears in. */
  readonly series: readonly ChartSeries[];
  /** The bars, from left to right. */
  readonly buckets: readonly ChartBucket[];
  /** Turns a value into the readout's text, with its unit, such as "1,200 tokens". */
  readonly format: (value: number) => string;
  /** The bars' height in pixels, without the axis or the series names. @default 88 */
  readonly height?: number;
  /**
   * The most bucket labels the axis shows. It shows fewer when they would collide at the chart's
   * width, always keeping the first and the last.
   *
   * @default 5
   */
  readonly ticks?: number;
  readonly className?: string;
  readonly style?: CSSProperties;
  readonly xstyle?: Restyle<"BarChart">;
}

function tickIndexes(count: number, ticks: number): readonly number[] {
  if (count <= ticks) return Array.from({ length: count }, (_slot, index) => index);

  return Array.from({ length: ticks }, (_slot, index) =>
    Math.round((index * (count - 1)) / (ticks - 1)),
  );
}

interface ReadoutProps {
  readonly bucket: ChartBucket | undefined;
  readonly series: readonly ChartSeries[];
  readonly format: (value: number) => string;
}

function Swatch({ tint }: { readonly tint: Tint | undefined }): ReactElement {
  return (
    <span
      aria-hidden="true"
      {...props(
        tint !== undefined && surfaceTheme[tint],
        styles.swatch,
        tint === undefined && styles.swatchQuiet,
      )}
    />
  );
}

interface SeriesStart {
  readonly from: number;
  readonly series: readonly ChartSeries[];
}

function seriesStarts(
  series: readonly ChartSeries[],
  buckets: readonly ChartBucket[],
): readonly SeriesStart[] {
  const starts = new Map<number, ChartSeries[]>();

  for (const [index, layer] of series.entries()) {
    const from = buckets.findIndex((bucket) => (bucket.values[index] ?? 0) > 0);

    if (from >= 0) starts.set(from, [...(starts.get(from) ?? []), layer]);
  }

  return [...starts]
    .map(([from, layers]) => ({ from, series: layers }))
    .toSorted((left, right) => left.from - right.from);
}

function SeriesKeys({
  series,
  buckets,
}: {
  readonly series: readonly ChartSeries[];
  readonly buckets: readonly ChartBucket[];
}): ReactElement {
  const starts = seriesStarts(series, buckets);

  return (
    <div {...props(text.xs, styles.keys(buckets.length))}>
      {starts.map((start, index) => (
        <span
          key={start.from}
          {...props(styles.key(start.from, starts[index + 1]?.from ?? buckets.length))}
        >
          {start.series.map((layer) => (
            <span key={layer.key} {...props(styles.keyItem)}>
              <Swatch tint={layer.tint} />
              {layer.label}
            </span>
          ))}
        </span>
      ))}
    </div>
  );
}

function Readout({ bucket, series, format }: ReadoutProps): ReactElement | null {
  if (bucket === undefined) return null;
  const present = series.filter((_layer, index) => (bucket.values[index] ?? 0) > 0).length;

  return (
    <div {...props(text.xs, styles.tip)}>
      <span {...props(styles.tipTitle)}>{bucket.label}</span>
      {series.map((layer, layerIndex) => {
        const value = bucket.values[layerIndex] ?? 0;

        return value <= 0 ? null : (
          <span key={layer.key} {...props(styles.tipRow)}>
            <span {...props(styles.tipKey)}>
              <Swatch tint={layer.tint} />
              {layer.label}
            </span>
            <span>{format(value)}</span>
          </span>
        );
      })}
      {present > 1 && (
        <span {...props(styles.tipRow, styles.tipTotal)}>
          <span>Total</span>
          <span>{format(bucket.values.reduce((sum, value) => sum + value, 0))}</span>
        </span>
      )}
    </div>
  );
}

/** Stacked bars over a run of periods, with a readout of each bar's values on hover. */
export function BarChart({
  label,
  series,
  buckets,
  format,
  height = 88,
  ticks = 5,
  className,
  style,
  xstyle,
}: BarChartProps): ReactElement {
  const labelFor = (key: unknown): string =>
    buckets.find((bucket) => bucket.key === key)?.label ?? "";

  const renderTick = ({
    x,
    y,
    payload,
    index,
    visibleTicksCount,
    className,
  }: XAxisTickContentProps): ReactElement => {
    const half = payload.offset ?? 0;
    const edge = index === 0 ? "start" : index === visibleTicksCount - 1 ? "end" : "middle";

    return (
      <text
        x={
          edge === "start"
            ? payload.coordinate - half
            : edge === "end"
              ? payload.coordinate + half
              : x
        }
        y={y}
        className={className}
        dominantBaseline="text-before-edge"
        textAnchor={edge}
        style={BAR_TEXT}
      >
        {labelFor(payload.value)}
      </text>
    );
  };

  const renderReadout = ({ active, activeIndex }: TooltipContentProps): ReactElement | null =>
    active ? (
      <Readout bucket={buckets[Number(activeIndex)]} series={series} format={format} />
    ) : null;

  return (
    <div
      role="img"
      aria-label={label}
      {...mergeStyleProps(props(styles.root, xstyle), className, style)}
    >
      {series.length > 1 && <SeriesKeys series={series} buckets={buckets} />}
      <div {...props(styles.plot(height + AXIS_HEIGHT))}>
        <Bars
          data={buckets}
          responsive
          {...props(styles.frame)}
          margin={NO_MARGIN}
          barCategoryGap={BAR_GAP_EACH_SIDE}
          accessibilityLayer={false}
        >
          <XAxis
            dataKey="key"
            height={AXIS_HEIGHT}
            ticks={tickIndexes(buckets.length, ticks).map((index) => buckets[index]?.key ?? "")}
            interval="preserveStartEnd"
            minTickGap={TICK_GAP}
            tickFormatter={labelFor}
            tick={renderTick}
            tickLine={false}
            tickSize={0}
            tickMargin={6}
            axisLine={false}
          />
          <YAxis hide domain={[0, "dataMax"]} />
          <Tooltip content={renderReadout} cursor={false} isAnimationActive={false} />
          {series.map((layer, index) => (
            <Bar
              key={layer.key}
              dataKey={(bucket: ChartBucket) => bucket.values[index] ?? 0}
              stackId="stack"
              isAnimationActive={false}
              className={
                layer.tint === undefined ? undefined : props(surfaceTheme[layer.tint]).className
              }
              fill={layer.tint === undefined ? role.fillPrimary : role.chartSeries}
            />
          ))}
        </Bars>
      </div>
    </div>
  );
}

/** The values a {@linkcode Sparkline} draws, and its size and hue. */
export interface SparklineProps {
  /** The points from left to right. The scale runs from zero to the largest value. */
  readonly values: readonly number[];
  /** The line's hue. Without one it draws in the secondary text colour. */
  readonly tint?: Tint;
  /** Names the trend for screen readers. Without it the line is hidden from them. */
  readonly label?: string;
  /** The width in pixels. @default 72 */
  readonly width?: number;
  /** The height in pixels. @default 20 */
  readonly height?: number;
  readonly className?: string;
  readonly style?: CSSProperties;
  readonly xstyle?: Restyle<"Sparkline">;
}

const SPARK_INSET = 1;

/** A small trend line, sized to sit in a line of text beside the number it tracks. */
export function Sparkline({
  values,
  tint,
  label,
  width = 72,
  height = 20,
  className,
  style,
  xstyle,
}: SparklineProps): ReactElement {
  const xMax = Math.max(values.length - 1, 1);
  const yMax = Math.max(...values, Number.EPSILON);
  const innerWidth = width - SPARK_INSET * 2;
  const innerHeight = height - SPARK_INSET * 2;

  const path = values
    .map((value, index) => {
      const x = SPARK_INSET + (index / xMax) * innerWidth;
      const y = SPARK_INSET + innerHeight - (value / yMax) * innerHeight;
      return `${index === 0 ? "M" : "L"}${x.toFixed(2)},${y.toFixed(2)}`;
    })
    .join("");

  return (
    <span
      role={label === undefined ? undefined : "img"}
      aria-label={label}
      aria-hidden={label === undefined ? true : undefined}
      {...mergeStyleProps(
        props(
          tint !== undefined && surfaceTheme[tint],
          styles.spark,
          tint !== undefined && styles.sparkTinted,
          xstyle,
        ),
        className,
        { width, height, ...style },
      )}
    >
      <svg width={width} height={height} {...props(styles.sparkSvg)}>
        <path
          d={path}
          fill="none"
          stroke="currentColor"
          strokeWidth={1.25}
          strokeLinejoin="round"
          strokeLinecap="round"
        />
      </svg>
    </span>
  );
}
