// The signs themselves, drawn from the code that ships them, so a board can't fall behind.
import type { CSSProperties } from "react";
import day from "../images/icon-day.png";
import night from "../images/icon-night.png";
import { NYTE_MARK_PATH, NYTE_MARK_VIEWBOX } from "../../../packages/ui/src/nyte-mark.ts";
import { SPINNER_DISC_STRIP, SPINNER_LIT_STRIP, SPINNER_SIZE } from "../../../packages/ui/src/spinner-frames.ts";
import * as built from "../../nds/kit/out/primitives.js";
import type { IconName } from "../../nds/kit/primitives.tsx";

const INK = {
  primary: "var(--nyte-content-primary)",
  secondary: "var(--nyte-content-secondary)",
  tertiary: "var(--nyte-content-tertiary)",
  warning: "light-dark(oklch(52.318% 0.11016 64.046), oklch(74.673% 0.17108 62.497))",
  activity: "oklch(60.276% 0.21771 257.424)",
  white: "oklch(100% 0 0)",
} as const;

export type Ink = keyof typeof INK;

const fill: CSSProperties = { display: "block", width: "100%", height: "100%" };

// The splash brings each moon up in turn, clockwise from the upper left, and leaves the rest at 0.28.
const RESTING = 0.28;

export interface MarkProps {
  ink?: Ink;
  /** The moon that leads while Nyte opens, clockwise from 1 at the upper left. 0 lights all four. */
  leading?: number;
}

/** Nyte's mark: four crescents in one ink. */
export function Mark({ ink = "primary", leading = 0 }: MarkProps) {
  const moons = NYTE_MARK_PATH.split(/(?<=Z)/u);
  return (
    <svg viewBox={NYTE_MARK_VIEWBOX} style={{ ...fill, color: INK[ink] }} fill="currentColor">
      {moons.map((moon, index) => (
        <path key={moon} d={moon} opacity={leading === 0 || leading === index + 1 ? 1 : RESTING} />
      ))}
    </svg>
  );
}

export interface PixelMoonProps {
  /**
   * The phase, of the 16 in a turn. 6 is where it stands under reduced motion.
   * @elyx_range {min: 0, max: 15, step: 1}
   */
  frame?: number;
  ink?: Ink;
}

/** The working moon at one of its phases, as Spinner draws it. */
export function PixelMoon({ frame = 6, ink = "secondary" }: PixelMoonProps) {
  return (
    <svg
      viewBox={`${frame * SPINNER_SIZE} 0 ${SPINNER_SIZE} ${SPINNER_SIZE}`}
      style={{ ...fill, overflow: "hidden", color: INK[ink] }}
      fill="currentColor"
      shapeRendering="crispEdges"
    >
      <path d={SPINNER_DISC_STRIP} opacity={0.26} />
      <path d={SPINNER_LIT_STRIP} />
    </svg>
  );
}

export interface AppIconProps {
  look?: "day" | "night";
}

/** The app icon, cut to its plate. The file has room around the plate for its shadow. */
export function AppIcon({ look = "night" }: AppIconProps) {
  const share = 100 / 0.805;
  return (
    <div style={{ ...fill, position: "relative", overflow: "hidden" }}>
      <img
        alt=""
        src={look === "day" ? day : night}
        style={{
          position: "absolute",
          left: `${(100 - share) / 2}%`,
          top: `${(100 - share) / 2}%`,
          width: `${share}%`,
          height: `${share}%`,
          maxWidth: "none",
        }}
      />
    </div>
  );
}

export interface GlyphProps {
  name?: IconName;
  size?: "xs" | "sm" | "md" | "lg";
  ink?: Ink;
}

/** A Central Icon from NDS, tinted. */
export function Glyph({ name = "moon", size = "sm", ink = "secondary" }: GlyphProps) {
  return (
    <span style={{ display: "inline-flex", color: INK[ink] }}>
      <built.Icon name={name} size={size} />
    </span>
  );
}

export interface RingProps {
  ink?: Ink;
}

/** The Loader ring, at the size of its layer. */
export function Ring({ ink = "secondary" }: RingProps) {
  return (
    <svg viewBox="0 0 16 16" style={{ ...fill, color: INK[ink] }} fill="none" stroke="currentColor" strokeWidth={1.5}>
      <circle cx={8} cy={8} r={6.25} opacity={0.25} />
      <path d="M8 1.75a6.25 6.25 0 0 1 6.25 6.25" strokeLinecap="round" />
    </svg>
  );
}
