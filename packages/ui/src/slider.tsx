import { radius, slider, target } from "./styles/schema.stylex.ts";
import { Slider as SliderPrimitive } from "@base-ui/react/slider";
import { create, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";

import { mergeStyleProps } from "./style.ts";
import { styled } from "./styled.tsx";
import type { StyledProps } from "./style.ts";
import type { Restyle } from "./styles/contracts.ts";
import { intent } from "./surface-theme.ts";
import { text } from "./styles/text.stylex.ts";
import { appearance, role, shadow, type } from "./styles/vars.stylex.ts";

const styles = create({
  label: { color: role.contentPrimary },
  value: {
    color: role.contentSecondary,
    fontSize: type.fontXs,
    lineHeight: type.leadingSm,
    fontVariantNumeric: "tabular-nums",
  },
  control: {
    display: "flex",
    alignItems: "center",
    width: { default: "100%", '[data-orientation="vertical"]': target.min },
    height: { default: target.min, '[data-orientation="vertical"]': "100%" },
    minWidth: target.min,
    minHeight: target.min,
    cursor: { default: appearance.cursorInteractive, "[data-disabled]": "default" },
    opacity: { default: 1, "[data-disabled]": 0.5 },
    touchAction: "none",
    userSelect: "none",
  },
  track: {
    width: { default: "100%", '[data-orientation="vertical"]': 6 },
    height: { default: 6, '[data-orientation="vertical"]': "100%" },
    borderRadius: radius.indicator,
    backgroundColor: role.bgControl,
    userSelect: "none",
  },
  indicator: {
    borderRadius: "inherit",
    backgroundColor: role.bgControlSelected,
  },
  thumb: {
    boxSizing: "border-box",
    width: slider.thumb,
    height: slider.thumb,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: role.strokePrimary,
    borderRadius: radius.pill,
    backgroundColor: role.contentOnControl,
    boxShadow: shadow.shadowSm,
    "::before": {
      content: '""',
      position: "absolute",
      top: "50%",
      left: "50%",
      translate: "-50% -50%",
      width: target.min,
      height: target.min,
      borderRadius: radius.pill,
    },
    outlineStyle: { default: "none", ":has(:focus-visible)": "solid" },
    outlineWidth: 1,
    outlineColor: appearance.focusRing,
    outlineOffset: 0,
    userSelect: "none",
  },
  rangeThumb: { pointerEvents: "none" },
});

function SliderRoot<Value extends number | readonly number[]>({
  xstyle,
  className,
  style,
  ...rest
}: StyledProps<SliderPrimitive.Root.Props<Value>>): ReactElement {
  return (
    <SliderPrimitive.Root<Value>
      thumbAlignment="edge"
      {...rest}
      {...mergeStyleProps(props(xstyle), className, style)}
    />
  );
}

function SliderThumb({
  xstyle,
  className,
  style,
  ...rest
}: StyledProps<SliderPrimitive.Thumb.Props, Restyle<"Slider.Thumb">>): ReactElement {
  return (
    <SliderPrimitive.Thumb
      data-slot="slider-thumb"
      {...rest}
      {...mergeStyleProps(
        (state: SliderPrimitive.Thumb.State) =>
          props(styles.thumb, state.values.length > 1 && styles.rangeThumb, xstyle),
        className,
        style,
      )}
    />
  );
}

/**
 * Picks a value by dragging a thumb along a track. Build it from `Root`, `Control`, `Track`,
 * `Indicator` and `Thumb`, with `Label` and `Value` when the slider shows its own text.
 */
export const Slider = {
  /** Holds the value, range and step. Thumbs sit flush with the track's ends by default. */
  Root: SliderRoot,
  /** A visible label, linked to the thumbs as their name. */
  Label: styled("Slider.Label", SliderPrimitive.Label, [text.base, styles.label]),
  /** The current value as text, in small tabular figures. */
  Value: styled("Slider.Value", SliderPrimitive.Value, styles.value),
  /** The area that takes the pointer and gives the track its hit area. */
  Control: styled("Slider.Control", SliderPrimitive.Control, styles.control),
  /** The rail the thumb moves along. */
  Track: styled("Slider.Track", SliderPrimitive.Track, styles.track),
  /** Fills the track up to the thumb, or between two thumbs, in the accent colour. */
  Indicator: styled("Slider.Indicator", SliderPrimitive.Indicator, [
    intent.primary,
    styles.indicator,
  ]),
  /** The handle people drag. It holds the hidden range input that takes keyboard focus. */
  Thumb: SliderThumb,
};
