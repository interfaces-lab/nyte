import { create, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import {
  Area,
  Bar,
  BarChart as Bars,
  CartesianGrid,
  ComposedChart,
  Line,
  Pie,
  PieChart as Pies,
  RechartsThemeProvider,
  ReferenceLine,
  Sector,
  Text,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type {
  PieSectorShapeProps,
  RechartsTheme,
  TooltipContentProps,
  YAxisTickContentProps,
} from "recharts";
import { platformScopes } from "@nyte-ai/ui/platform-colors";
import { radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { surfaceTheme } from "@nyte-ai/ui/surface-theme";
import type { Tint } from "@nyte-ai/ui/surface-theme";
import { role, shadow, type } from "@nyte-ai/ui/styles/vars.stylex";
import { useColorScheme } from "./scheme.ts";

const NONE: readonly never[] = [];

type Scheme = ReturnType<typeof useColorScheme>;

const HUES: readonly Tint[] = [
  "blue",
  "pink",
  "orange",
  "teal",
  "red",
  "yellow",
  "purple",
  "green",
];

const ACTIVE_SLICE_OFFSET = 3;

const PIE_INSET = 10 + ACTIVE_SLICE_OFFSET;

const PIE_MARGIN = { top: PIE_INSET, right: PIE_INSET, bottom: PIE_INSET, left: PIE_INSET };

const styles = create({
  chart: { display: "flex", flexDirection: "column", gap: space.s2, minWidth: 0 },
  plot: (height: number) => ({ height: `${String(height)}px`, minWidth: 0 }),
  frame: { width: "100%", height: "100%" },
  empty: (height: number) => ({
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    height: `${String(height)}px`,
    borderRadius: radius.card,
    backgroundColor: role.bgMutedTranslucent,
    color: role.contentSecondary,
  }),
  legend: {
    display: "flex",
    flexWrap: "wrap",
    columnGap: space.s3,
    rowGap: space.s1,
    color: role.contentSecondary,
  },
  key: { display: "inline-flex", alignItems: "center", gap: space.s1_5, minWidth: 0 },
  keyValue: { color: role.contentPrimary, fontVariantNumeric: "tabular-nums" },
  swatch: {
    width: 8,
    height: 8,
    flexShrink: 0,
    borderRadius: 2,
    backgroundColor: role.chartSeries,
  },
  readout: {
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
  readoutTitle: { color: role.contentSecondary },
  readoutRow: { display: "flex", justifyContent: "space-between", gap: space.s4 },
  readoutLabel: { display: "flex", alignItems: "center", gap: space.s1_5 },
  readoutTotal: {
    marginBlockStart: space.s0_5,
    paddingBlockStart: space.s0_5,
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: role.strokeQuaternary,
    fontWeight: type.weightMedium,
  },
});

type Format<Value> = (value: Value) => string;

interface Keyed {
  readonly id: string;
  readonly tint: Tint;
  readonly value?: string;
}

const paint = (scheme: Scheme, tint: Tint): string => platformScopes[scheme][tint].chartSeries;

const tintAt = (index: number): Tint => HUES[index % HUES.length] ?? "blue";

const chartTheme = (scheme: Scheme): RechartsTheme => ({
  typography: {
    fontFamily: type.fontSans,
    fontSize: type.fontXs,
    fontVariantNumeric: "tabular-nums",
  },
  axis: { stroke: role.contentSecondary },
  grid: { stroke: role.strokeTertiary },
  reference: { stroke: role.strokeSecondary },
  cursor: { stroke: role.strokeSecondary, strokeDasharray: "6 6" },
  graphicalItems: HUES.map((tint) => ({ stroke: paint(scheme, tint), fill: paint(scheme, tint) })),
});

const THEMES = { light: chartTheme("light"), dark: chartTheme("dark") };

/** The kit's chart styling for a hand-built Recharts chart: `<RechartsThemeProvider value={useChartTheme()}>`. */
export function useChartTheme(): RechartsTheme {
  return THEMES[useColorScheme()];
}

const nivoTheme = {
  text: {
    fontFamily: type.fontSans,
    fontSize: type.fontXs,
    fill: role.contentSecondary,
    fontVariantNumeric: "tabular-nums",
    outlineWidth: 0,
  },
  axis: { ticks: { line: { strokeWidth: 0 } }, domain: { line: { strokeWidth: 0 } } },
  grid: { line: { stroke: role.strokeTertiary, strokeWidth: 1 } },
  crosshair: { line: { stroke: role.strokeSecondary, strokeWidth: 1, strokeOpacity: 1 } },
  tooltip: {
    container: {
      paddingBlock: space.s1_5,
      paddingInline: space.s2,
      borderRadius: radius.control,
      background: role.bgElevated,
      boxShadow: shadow.shadowMdOutline,
      color: role.contentPrimary,
      fontFamily: type.fontSans,
      fontSize: type.fontXs,
      fontVariantNumeric: "tabular-nums",
    },
  },
};

/** @deprecated Charts draw with Recharts now. Use {@link useChartTheme}. */
export function useNivoTheme(): { readonly theme: typeof nivoTheme; readonly colors: string[] } {
  const scheme = useColorScheme();

  return { theme: nivoTheme, colors: HUES.map((tint) => paint(scheme, tint)) };
}

const MARGIN = { top: 10, right: 12, bottom: 0, left: 0 };

const AXIS = {
  axisLine: false,
  tickLine: false,
  tickSize: 0,
  tickMargin: 8,
  interval: "preserveStartEnd",
  minTickGap: 16,
} as const;

function Legend({ entries }: { readonly entries: readonly Keyed[] }): ReactElement {
  return (
    <div {...props(text.xs, styles.legend)}>
      {entries.map((entry) => (
        <span key={entry.id} {...props(styles.key)}>
          <span aria-hidden="true" {...props(surfaceTheme[entry.tint], styles.swatch)} />
          {entry.id}
          {entry.value === undefined ? null : (
            <span {...props(styles.keyValue)}>{entry.value}</span>
          )}
        </span>
      ))}
    </div>
  );
}

function Empty({ height }: { readonly height: number }): ReactElement {
  return <div {...props(text.sm, styles.empty(height))}>No data</div>;
}

function Plot({
  height,
  label,
  children,
}: {
  readonly height: number;
  readonly label: string;
  readonly children: ReactElement;
}): ReactElement {
  return (
    <div role="img" aria-label={label} {...props(styles.plot(height))}>
      <RechartsThemeProvider value={THEMES[useColorScheme()]}>{children}</RechartsThemeProvider>
    </div>
  );
}

function Readout({
  title,
  rows,
  total,
}: {
  readonly title: string;
  readonly rows: readonly (Keyed & { readonly value: string })[];
  readonly total?: string;
}): ReactElement {
  return (
    <div {...props(text.xs, styles.readout)}>
      <span {...props(styles.readoutTitle)}>{title}</span>
      {rows.map((row) => (
        <span key={row.id} {...props(styles.readoutRow)}>
          <span {...props(styles.readoutLabel)}>
            <span aria-hidden="true" {...props(surfaceTheme[row.tint], styles.swatch)} />
            {row.id}
          </span>
          <span>{row.value}</span>
        </span>
      ))}
      {total === undefined ? null : (
        <span {...props(styles.readoutRow, styles.readoutTotal)}>
          <span>Total</span>
          <span>{total}</span>
        </span>
      )}
    </div>
  );
}

const CURVES = { linear: "linear", monotone: "monotone", step: "stepAfter" } as const;

function rowLabel({ payload, ...tick }: YAxisTickContentProps): ReactElement {
  return (
    <Text {...tick} width={160} maxLines={1}>
      {String(payload.value)}
    </Text>
  );
}

function pieSlice({ isActive, outerRadius, ...slice }: PieSectorShapeProps): ReactElement {
  return (
    <Sector {...slice} outerRadius={isActive ? outerRadius + ACTIVE_SLICE_OFFSET : outerRadius} />
  );
}

interface LineSeriesInput {
  readonly id: string;
  readonly data: readonly { readonly x: number | string; readonly y: number }[];
  readonly tint?: Tint;
}

export function LineChart({
  series = NONE,
  height = 240,
  xFormat,
  yFormat,
  curve = "monotone",
  area = false,
  legend,
}: {
  readonly series?: readonly LineSeriesInput[];
  readonly height?: number;
  readonly xFormat?: Format<number | string>;
  readonly yFormat?: Format<number>;
  readonly curve?: keyof typeof CURVES;
  readonly area?: boolean;
  readonly legend?: boolean;
}): ReactElement {
  const scheme = useColorScheme();

  if (series.every((serie) => serie.data.length === 0)) return <Empty height={height} />;

  const categorical = series.some((serie) =>
    serie.data.some((point) => typeof point.x === "string"),
  );

  const formatX = (x: unknown): string =>
    xFormat !== undefined && (typeof x === "number" || typeof x === "string")
      ? xFormat(x)
      : String(x);
  const formatY = (y: unknown): string =>
    yFormat === undefined ? Number(y).toLocaleString() : yFormat(Number(y));

  const entries = series.map((serie, index) => ({
    id: serie.id,
    tint: serie.tint ?? tintAt(index),
  }));
  const dots = series.every((serie) => serie.data.length <= 24);
  const Series = area ? Area : Line;

  const renderReadout = ({ active, payload, label }: TooltipContentProps): ReactElement | null =>
    active && payload.length > 0 ? (
      <Readout
        title={formatX(label)}
        rows={entries.flatMap((entry) => {
          const item = payload.find((point) => point.name === entry.id);

          return item === undefined ? [] : [{ ...entry, value: formatY(item.value) }];
        })}
      />
    ) : null;

  return (
    <div {...props(styles.chart)}>
      <Plot height={height} label={`Line chart of ${entries.map((entry) => entry.id).join(", ")}`}>
        <ComposedChart
          responsive
          {...props(styles.frame)}
          margin={MARGIN}
          accessibilityLayer={false}
        >
          <CartesianGrid vertical={false} syncWithTicks />
          <XAxis
            {...AXIS}
            dataKey="x"
            type={categorical ? "category" : "number"}
            domain={categorical ? undefined : ["dataMin", "dataMax"]}
            allowDuplicatedCategory={false}
            tickFormatter={formatX}
          />
          <YAxis {...AXIS} width="auto" tickFormatter={formatY} />
          <ReferenceLine y={0} />
          <Tooltip content={renderReadout} isAnimationActive={false} />
          {entries.map((entry, index) => (
            <Series
              key={entry.id}
              data={series[index]?.data}
              dataKey="y"
              name={entry.id}
              type={CURVES[curve]}
              stroke={paint(scheme, entry.tint)}
              strokeWidth={2}
              fill={area ? paint(scheme, entry.tint) : "none"}
              fillOpacity={0.14}
              dot={dots ? { r: 4, strokeWidth: 2, fill: role.bgBase } : false}
              activeDot={{ r: 4, strokeWidth: 2, stroke: role.bgBase }}
              isAnimationActive={false}
            />
          ))}
        </ComposedChart>
      </Plot>
      {(legend ?? series.length > 1) ? <Legend entries={entries} /> : null}
    </div>
  );
}

type BarKey = string | { readonly key: string; readonly label?: string; readonly tint?: Tint };

export function BarChart({
  data = NONE,
  keys = NONE,
  indexBy,
  height = 240,
  layout = "vertical",
  mode = "stacked",
  valueFormat,
  legend,
}: {
  readonly data?: readonly Readonly<Record<string, number | string>>[];
  readonly keys?: readonly BarKey[];
  readonly indexBy: string;
  readonly height?: number;
  readonly layout?: "vertical" | "horizontal";
  readonly mode?: "grouped" | "stacked";
  readonly valueFormat?: Format<number>;
  readonly legend?: boolean;
}): ReactElement {
  const scheme = useColorScheme();

  if (data.length === 0 || keys.length === 0) return <Empty height={height} />;

  const format = (value: unknown): string =>
    valueFormat === undefined ? Number(value).toLocaleString() : valueFormat(Number(value));

  const layers = keys.map((key, index) =>
    typeof key === "string"
      ? { key, id: key, tint: tintAt(index) }
      : { key: key.key, id: key.label ?? key.key, tint: key.tint ?? tintAt(index) },
  );

  const horizontal = layout === "horizontal";
  const valueAxis = { type: "number", tickFormatter: format } as const;
  const categoryAxis = { type: "category", dataKey: indexBy } as const;

  const renderReadout = ({ active, activeIndex }: TooltipContentProps): ReactElement | null => {
    const datum = data[Number(activeIndex)];

    if (!active || datum === undefined) return null;
    const values = layers.map((layer) => ({ ...layer, value: Number(datum[layer.key] ?? 0) }));

    return (
      <Readout
        title={String(datum[indexBy])}
        rows={values.toReversed().map((row) => ({ ...row, value: format(row.value) }))}
        total={
          layers.length > 1 ? format(values.reduce((sum, row) => sum + row.value, 0)) : undefined
        }
      />
    );
  };

  return (
    <div {...props(styles.chart)}>
      <Plot height={height} label={`Bar chart of ${layers.map((layer) => layer.id).join(", ")}`}>
        <Bars
          data={data}
          layout={horizontal ? "vertical" : "horizontal"}
          responsive
          {...props(styles.frame)}
          margin={MARGIN}
          barCategoryGap="13%"
          barGap={2}
          stackOffset="sign"
          accessibilityLayer={false}
        >
          <CartesianGrid vertical={horizontal} horizontal={!horizontal} syncWithTicks />
          <XAxis {...AXIS} {...(horizontal ? valueAxis : categoryAxis)} />
          <YAxis
            {...AXIS}
            width="auto"
            {...(horizontal ? { ...categoryAxis, reversed: true, tick: rowLabel } : valueAxis)}
          />
          {horizontal ? <ReferenceLine x={0} /> : <ReferenceLine y={0} />}
          <Tooltip content={renderReadout} cursor={false} isAnimationActive={false} />
          {layers.map((layer) => (
            <Bar
              key={layer.key}
              dataKey={layer.key}
              name={layer.id}
              stackId={mode === "stacked" ? "stack" : undefined}
              fill={paint(scheme, layer.tint)}
              isAnimationActive={false}
            />
          ))}
        </Bars>
      </Plot>
      {(legend ?? keys.length > 1) ? <Legend entries={layers} /> : null}
    </div>
  );
}

interface PieDatum {
  readonly id: string;
  readonly value: number;
  readonly label?: string;
  readonly tint?: Tint;
}

export function PieChart({
  data = NONE,
  height = 240,
  donut = false,
  valueFormat,
  legend = true,
}: {
  readonly data?: readonly PieDatum[];
  readonly height?: number;
  readonly donut?: boolean;
  readonly valueFormat?: Format<number>;
  readonly legend?: boolean;
}): ReactElement {
  const scheme = useColorScheme();

  if (data.every((datum) => datum.value <= 0)) return <Empty height={height} />;

  const format = (value: number): string =>
    valueFormat === undefined ? value.toLocaleString() : valueFormat(value);

  const slices = data.map((datum, index) => {
    const tint = datum.tint ?? tintAt(index);

    return { ...datum, label: datum.label ?? datum.id, tint, fill: paint(scheme, tint) };
  });

  const entries = slices.map((slice) => ({
    id: slice.label,
    tint: slice.tint,
    value: format(slice.value),
  }));

  const renderReadout = ({ active, activeIndex }: TooltipContentProps): ReactElement | null => {
    const slice = slices[Number(activeIndex)];

    return active && slice !== undefined ? (
      <Readout title={slice.label} rows={[{ ...slice, value: format(slice.value) }]} />
    ) : null;
  };

  return (
    <div {...props(styles.chart)}>
      <Plot
        height={height}
        label={`Pie chart: ${entries.map((entry) => `${entry.id} ${entry.value}`).join(", ")}`}
      >
        <Pies responsive {...props(styles.frame)} margin={PIE_MARGIN} accessibilityLayer={false}>
          <Tooltip content={renderReadout} isAnimationActive={false} />
          <Pie
            data={slices}
            dataKey="value"
            nameKey="label"
            innerRadius={donut ? "62%" : 0}
            outerRadius="100%"
            startAngle={90}
            endAngle={-270}
            paddingAngle={1}
            cornerRadius={2}
            stroke="none"
            shape={pieSlice}
            isAnimationActive={false}
          />
        </Pies>
      </Plot>
      {legend ? <Legend entries={entries} /> : null}
    </div>
  );
}
