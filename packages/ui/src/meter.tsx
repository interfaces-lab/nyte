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

export const Meter = {
  Root: styled("Meter.Root", MeterPrimitive.Root, styles.root),
  Label: styled("Meter.Label", MeterPrimitive.Label, [text.sm, styles.label]),
  /** The value as text, a percentage of the range unless the root has a `format`. */
  Value: styled("Meter.Value", MeterPrimitive.Value, [text.sm, styles.value]),
  Track: styled("Meter.Track", MeterPrimitive.Track, styles.track),
  Indicator: styled("Meter.Indicator", MeterPrimitive.Indicator, [
    intent.primary,
    styles.indicator,
  ]),
};
