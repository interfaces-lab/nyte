// Charts drawn from a seed or from figures typed into `values`. Titles, legends and tables around them are layers.
import type { CSSProperties } from "react";

/** Numbers from 0 to 1 that look random, and are the same for the same seed. */
function randomFrom(seed: number) {
  let state = Math.imul(Math.round(seed) + 1, 0x9e3779b1);
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

type Level = "light" | "typical" | "heavy";
type Unit = "$" | "tokens";

const ink = (alpha: number) => `light-dark(rgba(44, 44, 43, ${alpha}), rgba(240, 239, 237, ${alpha}))`;
const RAMP = [0.5, 0.3, 0.17, 0.08];
const label: CSSProperties = {
  fontFamily: "var(--nyte-font-family-sans)",
  fontSize: 11,
  lineHeight: "14px",
  fontVariantNumeric: "tabular-nums",
  color: "var(--nyte-content-tertiary)",
  whiteSpace: "nowrap",
};

/** A dashed rule. The renderer draws CSS dashes solid, so each dash is its own box. */
export function Dashes({ color, dash = 3, gap = 3 }: { color: string; dash?: number; gap?: number }) {
  return (
    <div style={{ display: "flex", gap, width: "100%", height: 1, overflow: "hidden" }}>
      {Array.from({ length: 240 }, (_, index) => (
        <div key={index} style={{ flex: `0 0 ${dash}px`, height: 1, background: color }} />
      ))}
    </div>
  );
}

function parse(values: string): number[] {
  return values
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part !== "")
    .map(Number)
    .filter((value) => Number.isFinite(value));
}

/** Days of use: quiet weekends, a few spikes, and for a light user mostly nothing. */
function makeDays(seed: number, count: number, level: Level, peak: number): number[] {
  const random = randomFrom(seed);
  const days = Array.from({ length: count }, (_, index) => {
    const weekend = index % 7 === 5 || index % 7 === 6 ? 0.35 : 1;
    if (level === "light") return index >= count - 3 && random() > 0.3 ? 0.3 + random() * 0.7 : 0;
    const growth = level === "heavy" ? 0.45 + 0.55 * (index / Math.max(count - 1, 1)) : 1;
    const spike = random() > 0.92 ? 1.6 : 1;
    return weekend * growth * spike * (0.35 + random() * 0.5);
  });
  const top = Math.max(...days, 0.0001);
  return days.map((day) => (day / top) * peak);
}

function formatValue(value: number, unit: Unit): string {
  if (unit === "tokens") {
    if (value >= 1e9) return `${(value / 1e9).toFixed(value >= 1e10 ? 0 : 1)}B`;
    if (value >= 1e6) return `${(value / 1e6).toFixed(value >= 1e7 ? 0 : 1)}M`;
    if (value >= 1e3) return `${(value / 1e3).toFixed(value >= 1e4 ? 0 : 1)}K`;
    return String(Math.round(value));
  }
  if (value >= 10_000) return `$${(value / 1000).toFixed(0)}K`;
  if (value >= 1000) return `$${(value / 1000).toFixed(1)}K`;
  if (value >= 100) return `$${value.toFixed(0)}`;
  return `$${value.toFixed(2)}`;
}

type ColumnsProps = {
  /** Any whole number: each gives another stretch of days. */
  seed?: number;
  /** How many days or weeks. */
  bars?: number;
  /** Real figures, oldest first and separated by commas. They replace the seed, bars and peak. */
  values?: string;
  /** Light is a few cents on a couple of days. Heavy grows over the range and spikes. */
  level?: Level;
  /** The tallest bar, in the unit. */
  peak?: number;
  unit?: Unit;
  /** Total is one bar a day. Stacked splits it by model, largest at the bottom. Focus lights one model against the rest. */
  mode?: "total" | "stacked" | "focus";
  /** Layers in a stacked bar. The last one is every other model. */
  series?: number;
  /** The largest model's share of a day, from 0 to 100. */
  dominance?: number;
  /** A dashed line at the daily average, named above the bars unless they carry figures. */
  average?: boolean;
  /** The figure above each bar. Leave off past 14 bars. */
  valueLabels?: boolean;
  /** The last bar is today and still filling. */
  partial?: boolean;
  /** Labels under the bars, separated by commas: one per bar, or a few spread evenly. */
  axis?: string;
  /** The widest a bar gets, in px. */
  barWidth?: number;
};

/** Spend or tokens per day as columns. */
export function Columns({
  seed = 4,
  bars = 30,
  values = "",
  level = "typical",
  peak = 700,
  unit = "$",
  mode = "total",
  series = 4,
  dominance = 60,
  average = true,
  valueLabels = false,
  partial = true,
  axis = "",
  barWidth = 40,
}: ColumnsProps) {
  const typed = parse(values);
  const days = typed.length > 0 ? typed : makeDays(seed, bars, level, peak);
  const count = days.length;
  const top = Math.max(...days, 0);
  const scale = top === 0 ? 1 : top * (valueLabels ? 1 : 1.04);
  const active = days.filter((day) => day > 0);
  const mean = active.length === 0 ? 0 : days.reduce((sum, day) => sum + day, 0) / count;
  const showMean = average && active.length >= 3;
  const random = randomFrom(seed + 17);
  const ticks = axis === "" ? [] : axis.split(",").map((tick) => tick.trim());
  const layers = Math.max(2, Math.min(Math.round(series), RAMP.length));
  const gap = count > 60 ? 1 : count > 14 ? 2 : 4;

  const split = (): number[] => {
    const lead = Math.max(0.05, Math.min(0.98, dominance / 100 + (random() - 0.5) * 0.16));
    if (mode === "focus") return [lead, 1 - lead];
    const rest = Array.from({ length: layers - 1 }, (_, index) => (0.5 + random() * 0.5) / 2 ** index);
    const restSum = rest.reduce((sum, part) => sum + part, 0);
    return [lead, ...rest.map((part) => (part / restSum) * (1 - lead))];
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", width: "100%", height: "100%", gap: 6 }}>
      {showMean && !valueLabels && (
        <div style={{ ...label, display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 6, height: 14 }}>
          <div style={{ width: 15 }}>
            <Dashes color={ink(0.5)} />
          </div>
          avg {formatValue(mean, unit)}/day
        </div>
      )}
      <div style={{ position: "relative", flex: 1, minHeight: 0, display: "flex", gap, paddingTop: valueLabels ? 18 : 0 }}>
        {days.map((day, index) => {
          const today = partial && index === count - 1;
          const shares = mode === "total" ? [1] : split();
          const height = `${(day / scale) * 100}%`;
          return (
            <div key={index} style={{ flex: "1 1 0", minWidth: 0, display: "flex", justifyContent: "center", alignItems: "flex-end" }}>
              <div
                style={{
                  position: "relative",
                  width: "100%",
                  maxWidth: barWidth,
                  height: day === 0 ? 2 : height,
                  minHeight: 2,
                  display: "flex",
                  flexDirection: "column-reverse",
                  gap: mode === "total" || count > 45 ? 0 : 1,
                  borderRadius: "2px 2px 0 0",
                  boxSizing: "border-box",
                  border: today && day > 0 ? `1px solid ${ink(0.3)}` : "none",
                  borderBottom: "none",
                }}
              >
                {day === 0 ? (
                  <div style={{ height: "100%", background: ink(0.1) }} />
                ) : (
                  shares.map((share, layer) => (
                    <div
                      key={layer}
                      style={{
                        flex: "none",
                        height: `${share * 100}%`,
                        minHeight: 0,
                        borderRadius: layer === shares.length - 1 ? "2px 2px 0 0" : 0,
                        background:
                          mode === "total"
                            ? ink(today ? 0.08 : 0.22)
                            : mode === "focus"
                              ? layer === 0
                                ? "var(--nyte-chart-series)"
                                : ink(0.12)
                              : ink(RAMP[layer] ?? 0.08),
                      }}
                    />
                  ))
                )}
                {valueLabels && day > 0 && (
                  <span style={{ ...label, position: "absolute", bottom: "100%", left: "50%", transform: "translateX(-50%)", paddingBottom: 4 }}>
                    {formatValue(day, unit)}
                  </span>
                )}
              </div>
            </div>
          );
        })}
        {showMean && (
          <div style={{ position: "absolute", left: 0, right: 0, bottom: `${(mean / scale) * 100}%`, height: 1 }}>
            <Dashes color={ink(0.4)} />
            {valueLabels && <span style={{ ...label, position: "absolute", right: 0, top: 3 }}>avg</span>}
          </div>
        )}
      </div>
      {ticks.length > 0 && (
        <div style={{ position: "relative", height: 14, display: "flex", gap }}>
          {ticks.length === count
            ? ticks.map((tick, index) => (
                <span key={index} style={{ ...label, flex: "1 1 0", minWidth: 0, textAlign: "center" }}>
                  {tick}
                </span>
              ))
            : ticks.map((tick, index) => (
                <span key={index} style={{ ...label, position: "absolute", left: `${(Math.round((index * count) / ticks.length) / count) * 100}%` }}>
                  {tick}
                </span>
              ))}
        </div>
      )}
    </div>
  );
}

type SparkProps = {
  /** Any whole number: each gives another model's days. */
  seed?: number;
  /** How many days. */
  bars?: number;
  /** Real figures, oldest first and separated by commas. */
  values?: string;
  level?: Level;
  /** How tall the tallest bar stands against the layer, from 0 to 100. Under 100 keeps a small model small beside a large one. */
  height?: number;
  kind?: "bars" | "line";
};

/** One model's days at a glance. */
export function Spark({ seed = 2, bars = 7, values = "", level = "typical", height = 100, kind = "bars" }: SparkProps) {
  const typed = parse(values);
  const days = typed.length > 0 ? typed : makeDays(seed, bars, level, 1);
  const top = Math.max(...days, 0.0001);
  const reach = Math.max(4, Math.min(height, 100)) / 100;
  if (kind === "line") {
    const span = Math.max(days.length - 1, 1);
    const path = days.map((day, index) => `${index === 0 ? "M" : "L"}${(index / span) * 100},${100 - (day / top) * reach * 100}`).join(" ");
    return (
      <div style={{ position: "relative", width: "100%", height: "100%" }}>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", overflow: "visible" }}>
          <path d={path} fill="none" stroke="var(--nyte-content-tertiary)" strokeWidth={1.5} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        </svg>
      </div>
    );
  }
  return (
    <div style={{ display: "flex", alignItems: "flex-end", gap: days.length > 30 ? 0.5 : 1.5, width: "100%", height: "100%" }}>
      {days.map((day, index) => (
        <div key={index} style={{ flex: "1 1 0", minWidth: 0, height: day === 0 ? 1 : `${(day / top) * reach * 100}%`, minHeight: 1, borderRadius: 1, background: ink(day === 0 ? 0.12 : 0.3) }} />
      ))}
    </div>
  );
}
