// Drawn from a value, so layers can't hold it: a bar with a tick.
import type { CSSProperties } from "react";

type Tone = "neutral" | "danger";

const INK: Record<Tone, string> = {
  neutral: "var(--nyte-content-secondary)",
  danger: "light-dark(oklch(49.587% 0.14862 23.872), oklch(68.091% 0.20772 22.387))",
};

const fillBox: CSSProperties = { position: "relative", width: "100%", height: "100%" };

type PaceMeterProps = {
  /** Share of the limit used, from 0 to 100. */
  used?: number;
  /** Share of the window that has passed, from 0 to 100. 0 leaves the tick out, as when the reset time is unknown. */
  elapsed?: number;
  /** Danger is for a limit that is reached. */
  tone?: Tone;
  /** The last read failed, so the bar is an outline of the last value. */
  stale?: boolean;
  /** The bar's height in px. The tick stands as tall as the layer. */
  thickness?: number;
};

/** A limit's bar: how much is used, and a tick at how much of the window has passed. */
export function PaceMeter({ used = 25, elapsed = 60, tone = "neutral", stale = false, thickness = 4 }: PaceMeterProps) {
  const width = Math.max(0, Math.min(used, 100));
  const radius = thickness / 2;
  return (
    <div style={{ ...fillBox, display: "flex", alignItems: "center" }}>
      <div style={{ position: "relative", width: "100%", height: thickness, borderRadius: radius, background: "var(--nyte-fill-tertiary)" }}>
        <div
          style={{
            position: "absolute",
            insetBlock: 0,
            left: 0,
            width: `${width}%`,
            minWidth: width > 0 ? thickness : 0,
            borderRadius: radius,
            boxSizing: "border-box",
            background: stale ? "transparent" : INK[tone],
            border: stale ? "1px solid var(--nyte-content-quaternary)" : "none",
          }}
        />
      </div>
      {elapsed > 0 && elapsed < 100 && (
        <div
          style={{
            position: "absolute",
            left: `${elapsed}%`,
            top: 0,
            bottom: 0,
            width: 1.5,
            marginLeft: -0.75,
            borderRadius: 1,
            background: stale ? "var(--nyte-content-quaternary)" : "var(--nyte-content-primary)",
          }}
        />
      )}
    </div>
  );
}
