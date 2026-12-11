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
  root: { minWidth: 0 },
  frame: { width: "100%", height: "100%" },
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

const NO_MARGIN = { top: 0, right: 0, bottom: 0, left: 0 };

export interface ChartSeries {
  readonly key: string;
  readonly label: string;
  readonly tint: Tint;
}

export interface ChartBucket {
  readonly key: string;
  readonly label: string;
  readonly values: readonly number[];
}

export interface BarChartProps {
  readonly label: string;
  readonly series: readonly ChartSeries[];
  readonly buckets: readonly ChartBucket[];
  readonly format: (value: number) => string;
  readonly height?: number;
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

function Readout({ bucket, series, format }: ReadoutProps): ReactElement | null {
  if (bucket === undefined) return null;

  return (
    <div {...props(text.xs, styles.tip)}>
      <span {...props(styles.tipTitle)}>{bucket.label}</span>
      {series.map((layer, layerIndex) => {
        const value = bucket.values[layerIndex] ?? 0;

        return value <= 0 ? null : (
          <span key={layer.key} {...props(styles.tipRow)}>
            <span {...props(styles.tipKey)}>
              <span aria-hidden="true" {...props(surfaceTheme[layer.tint], styles.swatch)} />
              {layer.label}
            </span>
            <span>{format(value)}</span>
          </span>
        );
      })}
      {series.length > 1 && (
        <span {...props(styles.tipRow, styles.tipTotal)}>
          <span>Total</span>
          <span>{format(bucket.values.reduce((sum, value) => sum + value, 0))}</span>
        </span>
      )}
    </div>
  );
}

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
  const renderTick = ({
    x,
    y,
    payload,
    index,
    visibleTicksCount,
  }: XAxisTickContentProps): ReactElement => (
    <text
      x={x}
      y={y}
      dominantBaseline="text-before-edge"
      textAnchor={index === 0 ? "start" : index === visibleTicksCount - 1 ? "end" : "middle"}
      style={BAR_TEXT}
    >
      {buckets.find((bucket) => bucket.key === payload.value)?.label}
    </text>
  );

  const renderReadout = ({ active, activeIndex }: TooltipContentProps): ReactElement | null =>
    active ? (
      <Readout bucket={buckets[Number(activeIndex)]} series={series} format={format} />
    ) : null;

  return (
    <div
      role="img"
      aria-label={label}
      {...mergeStyleProps(props(styles.root, xstyle), className, {
        height: height + AXIS_HEIGHT,
        ...style,
      })}
    >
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
          interval={0}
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
            className={props(surfaceTheme[layer.tint]).className}
            fill={role.chartSeries}
          />
        ))}
      </Bars>
    </div>
  );
}

export interface SparklineProps {
  readonly values: readonly number[];
  readonly tint?: Tint;
  readonly label?: string;
  readonly width?: number;
  readonly height?: number;
  readonly className?: string;
  readonly style?: CSSProperties;
  readonly xstyle?: Restyle<"Sparkline">;
}

const SPARK_INSET = 1;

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
