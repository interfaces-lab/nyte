# Slider

Import from `@nyte-ai/ui/slider`.

Picks a value from a range by dragging a thumb along a track. Use it when the position matters more than the exact number, such as contrast or a width.

## Usage

- Show the current value beside the slider, with `Slider.Value` or your own text.
- Name the thumb with `Slider.Label`, or with `aria-label` on `Slider.Thumb` when the label sits elsewhere.
- Set `aria-valuetext` on `Slider.Thumb` when the number needs a unit to make sense, such as "720 pixels".
- Set `step` to the smallest change people can see.
- Run slow work in `onValueCommitted`, which fires when the drag ends. Keep `onValueChange` for the live preview.
- Don't use a slider when people need to type an exact value. Use `NumberField`.
- Don't use a slider for a few named levels, such as low, medium and high. Use a `ToggleGroup`.
- Don't leave out `Slider.Control`. It takes the pointer and gives the thin track a hit area people can grab.

## Accessibility

- Each thumb holds a hidden range input. Arrow keys step the value, Page Up and Page Down take larger steps, and Home and End jump to the ends.
- The thumb has no name unless `Slider.Label` or `aria-label` gives it one.
- The thumb is 14px with a 24px hit area, and 22px with a 44px hit area on touch screens.
- The thumb shows a focus ring while its input has keyboard focus.
- With two thumbs, the thumbs ignore the pointer and a drag on the control moves the nearer one.

## `Slider.Root`

Holds the value, range and step. Put the other parts inside it.

- `thumbAlignment` (`"center" | "edge" | "edge-client-only"`, default `"edge"`): Where the thumb sits at the ends of the range. Nyte defaults it to `edge`, where Base UI defaults to `center`.
  - `"center"`: The thumb's centre sits on the end of the track, so it overhangs.
  - `"edge"`: The thumb stays inside the track, with its edge on the track's end.
  - `"edge-client-only"`: Like `edge`, but placed after the page hydrates, which ships less code.
- `xstyle` (`StyleXStyles`, web only): StyleX styles for the root, such as its width and how it lays out a label row above the track.

## `Slider.Label`

A visible label, linked to the thumbs as their name.

- `xstyle` (`Restyle<"Slider.Label">`, web only): StyleX styles for the label's margin and flex placement.

## `Slider.Value`

The current value as text, in small tabular figures so it doesn't jitter while dragging.

- `xstyle` (`Restyle<"Slider.Value">`, web only): StyleX styles for the value's margin and flex placement.

## `Slider.Control`

The area that takes the pointer. It fills the width and is 24px tall, or 44px on touch screens. Put `Slider.Track` inside it.

- `xstyle` (`Restyle<"Slider.Control">`, web only): StyleX styles for the control's margin, flex placement and width.

## `Slider.Track`

The 6px rail the thumb moves along. Put `Slider.Indicator` and `Slider.Thumb` inside it.

- `xstyle` (`Restyle<"Slider.Track">`, web only): StyleX styles for the track's margin and flex placement.

## `Slider.Indicator`

Fills the track from the start to the thumb, or between two thumbs, in the accent colour. Leave it out for a value with no natural start, such as a width.

- `xstyle` (`Restyle<"Slider.Indicator">`, web only): StyleX styles for the indicator's margin and flex placement.

## `Slider.Thumb`

The handle people drag. Render one per value.

- `xstyle` (`Restyle<"Slider.Thumb">`, web only): StyleX styles for the thumb's margin and flex placement.
