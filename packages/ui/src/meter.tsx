import { Meter as MeterPrimitive } from "@base-ui/react/meter";
import { create } from "@stylexjs/stylex";

import { radius, space } from "./styles/schema.stylex.ts";
import { styled } from "./styled.tsx";
import { intent } from "./surface-theme.ts";
import { text } from "./styles/text.stylex.ts";
import { motion, role } from "./styles/vars.stylex.ts";

const styles = create({
  root: { display: "flex", flexDirection: "column", gap: space.s1_5, minWidth: 0 },
  label: { color: role.contentPrimary },
  value: {
    color: role.contentSecondary,
    fontVariantNumeric: "tabular-nums",
  },
  track: {
    height: 4,
    overflow: "clip",
    borderRadius: radius.indicator,
    backgroundColor: role.fillSecondary,
  },
  indicator: {
    height: "100%",
    backgroundColor: role.bgInteractiveStrong,
    transitionProperty: "width, background-color",
    transitionDuration: motion.durationFast,
    transitionTimingFunction: motion.easeOut,
    "@media (prefers-reduced-motion: reduce)": { transitionProperty: "none" },
  },
});

/** A measured amount within a known range, such as how full a context window is. */
export const Meter = {
  /** Holds the parts and takes the `value`, `min`, `max` and `format`. */
  Root: styled("Meter.Root", MeterPrimitive.Root, styles.root),
  /** The meter's name, which screen readers read with its value. */
  Label: styled("Meter.Label", MeterPrimitive.Label, [text.sm, styles.label]),
  /** The value as text, a percentage of the range unless the root has a `format`. */
  Value: styled("Meter.Value", MeterPrimitive.Value, [text.sm, styles.value]),
  /** The bar the fill sits in. */
  Track: styled("Meter.Track", MeterPrimitive.Track, styles.track),
  /** The fill, as wide as the value's share of the range. */
  Indicator: styled("Meter.Indicator", MeterPrimitive.Indicator, [
    intent.primary,
    styles.indicator,
  ]),
};
