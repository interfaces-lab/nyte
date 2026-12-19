# Resizable

Import from `@nyte-ai/ui/resizable`.

A handle between two panes, such as a sidebar and the content beside it, that people drag or move with the arrow keys to resize them. It reports the drag and the keys, and you decide what they do to the sizes and where to keep them.

## Usage

- Place it with `position: absolute` along the edge it resizes, through `xstyle`, and make it wide enough to grab, such as 8px.
- Show the drag as it happens from `onDrag`, and save the size once in `onDragEnd` when `commit` is true. On false, put the size back.
- Handle every step in `onStep`: a small step for an arrow key, a larger one with Shift, and the minimum and maximum for Home and End.
- Keep `value` current, with the size people see now and the limits you allow.
- Set `onReset` to go back to the default size on a double-click, and say so in `title`.
- Don't draw a line where panes already have a gap between them. Set `rule="none"`.
- Don't save the size on every `onDrag`. Save it once the drag ends.
- Don't leave out `valueText` when `value` isn't in pixels, such as a percentage. Screen readers read the number as it is.

## Accessibility

- A `separator` with `aria-orientation`, `aria-valuenow`, `aria-valuemin` and `aria-valuemax`, named by `label`, such as "Resize sidebar". It takes keyboard focus and shows a focus ring.
- The arrow keys along its axis call `onStep`, with `large` set while Shift is held. Home and End ask for the minimum and the maximum. In a right-to-left page the left and right arrows swap, so they still move the handle the way they point.
- Escape during a drag cancels it, and `onDragEnd` gets `commit: false`.

## `ResizeHandle`

The handle. It draws nothing but a resize cursor, a focus ring and, unless `rule` is `none`, a thin line along its middle.

- `orientation` (`"vertical" | "horizontal"`, required): Which way the handle runs.
  - `"vertical"`: Between two columns. Dragging it changes their widths.
  - `"horizontal"`: Between two rows. Dragging it changes their heights.
- `label` (`string`, required): The accessible name, such as "Resize sidebar".
- `value` (`{ now: number; min: number; max: number }`, required): The size the handle controls now and its limits, read by screen readers. Use the unit you resize in, such as pixels or a percentage.
- `valueText` (`string`): The value as screen readers should read it, such as "40%".
- `rule` (`"hover" | "always" | "none"`, default `"hover"`): The line drawn along the middle of the handle.
  - `"hover"`: Shows on hover, focus and drag. The default.
  - `"always"`: Always shows, as the divider between two panes.
  - `"none"`: Never shows, for a handle in a gap that already parts the panes.
- `onDragStart` (`() => void`): Runs when a drag starts. Remember the size to measure from here.
- `onDrag` (`(delta: number) => void`, required): Runs as the pointer moves, with its distance in pixels from where the drag started. It's positive toward the end of the line, or down.
- `onDragEnd` (`(commit: boolean, delta: number) => void`, required): Runs when the drag ends, with the final distance. `commit` is false when Escape or the system cancelled it.
- `onStep` (`(step: ResizeStep) => void`, required): Runs on an arrow key, Home or End. A step of kind `"by"` has a `direction` of -1 or 1 and `large` when Shift is held. `"start"` and `"end"` ask for the minimum and the maximum.
- `onReset` (`() => void`): Runs on a double-click, usually to go back to the default size.
- `xstyle` (`Restyle<"ResizeHandle">`, web only): StyleX styles that place the handle, such as `insetBlock`, `insetInlineEnd` and `width`.
