# Meter

Import from `@nyte-ai/ui/meter`.

Shows how much of a known range is used, such as a context window or a usage limit. Use it for an amount, not for how far a task has got.

## Usage

- Put a `Meter.Label` in every meter. It names the meter for screen readers.
- Pass `format` to `Meter.Root` when the value isn't a percentage, such as `{ style: "unit", unit: "megabyte" }`. `Meter.Value` and the value screen readers hear both use it.
- Set `min` and `max` on `Meter.Root` when the range isn't 0 to 100. The fill and the percentage come from them.
- Lay out the label and value yourself, such as in a row above the track. `Meter.Root` only stacks its children in a column.
- Don't use a meter for a task's progress, such as a download. Screen readers announce a meter as a measurement.
- Don't leave out `Meter.Track`. It gives the bar its 4px height and gray background, and `Meter.Indicator` fills it.
- Don't count on colour to warn that an amount is high. The fill is always the accent colour, so say it in the label or value.

## Accessibility

- `Meter.Root` has the `meter` role, with the value, the range and a value text from `format`.
- `Meter.Label` names the meter. Without one, give `Meter.Root` an `aria-label`.
- `Meter.Value` is hidden from screen readers, since the root already reports the value.
- With reduced motion on, the fill jumps to a new width instead of easing.

## `Meter.Root`

Holds the parts of a meter and takes its `value`, `min`, `max` and `format`. It stacks its children in a column with a small gap.

- `xstyle` (`Restyle<"Meter.Root">`, web only): StyleX styles for the meter's place in a layout and its width.

## `Meter.Label`

The meter's name, in small primary text.

- `xstyle` (`Restyle<"Meter.Label">`, web only): StyleX styles for the label's place in a layout, its width and its text.

## `Meter.Value`

The value as text, in small secondary text with digits of even width. It shows a percentage of the range unless the root has a `format`.

- `xstyle` (`Restyle<"Meter.Value">`, web only): StyleX styles for the value's place in a layout, its width and its text.

## `Meter.Track`

The 4px bar the fill sits in.

- `xstyle` (`Restyle<"Meter.Track">`, web only): StyleX styles for the track's place in a layout and its width.

## `Meter.Indicator`

The fill, in the accent colour, as wide as the value's share of the range. It eases to a new width when the value changes.

- `xstyle` (`Restyle<"Meter.Indicator">`, web only): StyleX styles for the fill's place in a layout.
