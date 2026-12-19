import type { ComponentDoc } from "./doc.ts";

export const doc: ComponentDoc<typeof import("./resizable.tsx")> = {
  status: "public",
  title: "Resizable",
  summary:
    "A handle between two panes, such as a sidebar and the content beside it, that people drag or move with the arrow keys to resize them. It reports the drag and the keys, and you decide what they do to the sizes and where to keep them.",
  guidance: {
    do: [
      "Place it with `position: absolute` along the edge it resizes, through `xstyle`, and make it wide enough to grab, such as 8px.",
      "Show the drag as it happens from `onDrag`, and save the size once in `onDragEnd` when `commit` is true. On false, put the size back.",
      "Handle every step in `onStep`: a small step for an arrow key, a larger one with Shift, and the minimum and maximum for Home and End.",
      "Keep `value` current, with the size people see now and the limits you allow.",
      "Set `onReset` to go back to the default size on a double-click, and say so in `title`.",
    ],
    dont: [
      'Don\'t draw a line where panes already have a gap between them. Set `rule="none"`.',
      "Don't save the size on every `onDrag`. Save it once the drag ends.",
      "Don't leave out `valueText` when `value` isn't in pixels, such as a percentage. Screen readers read the number as it is.",
    ],
  },
  accessibility: [
    'A `separator` with `aria-orientation`, `aria-valuenow`, `aria-valuemin` and `aria-valuemax`, named by `label`, such as "Resize sidebar". It takes keyboard focus and shows a focus ring.',
    "The arrow keys along its axis call `onStep`, with `large` set while Shift is held. Home and End ask for the minimum and the maximum. In a right-to-left page the left and right arrows swap, so they still move the handle the way they point.",
    "Escape during a drag cancels it, and `onDragEnd` gets `commit: false`.",
  ],
  components: {
    ResizeHandle: {
      summary:
        "The handle. It draws nothing but a resize cursor, a focus ring and, unless `rule` is `none`, a thin line along its middle.",
      props: {
        orientation: {
          description: "Which way the handle runs.",
          values: {
            vertical: "Between two columns. Dragging it changes their widths.",
            horizontal: "Between two rows. Dragging it changes their heights.",
          },
          required: true,
        },
        label: {
          description: 'The accessible name, such as "Resize sidebar".',
          type: "string",
          required: true,
        },
        value: {
          description:
            "The size the handle controls now and its limits, read by screen readers. Use the unit you resize in, such as pixels or a percentage.",
          type: "{ now: number; min: number; max: number }",
          required: true,
        },
        valueText: {
          description: 'The value as screen readers should read it, such as "40%".',
          type: "string",
        },
        rule: {
          description: "The line drawn along the middle of the handle.",
          values: {
            hover: "Shows on hover, focus and drag. The default.",
            always: "Always shows, as the divider between two panes.",
            none: "Never shows, for a handle in a gap that already parts the panes.",
          },
          default: "hover",
        },
        onDragStart: {
          description: "Runs when a drag starts. Remember the size to measure from here.",
          type: "() => void",
        },
        onDrag: {
          description:
            "Runs as the pointer moves, with its distance in pixels from where the drag started. It's positive toward the end of the line, or down.",
          type: "(delta: number) => void",
          required: true,
        },
        onDragEnd: {
          description:
            "Runs when the drag ends, with the final distance. `commit` is false when Escape or the system cancelled it.",
          type: "(commit: boolean, delta: number) => void",
          required: true,
        },
        onStep: {
          description:
            'Runs on an arrow key, Home or End. A step of kind `"by"` has a `direction` of -1 or 1 and `large` when Shift is held. `"start"` and `"end"` ask for the minimum and the maximum.',
          type: "(step: ResizeStep) => void",
          required: true,
        },
        onReset: {
          description: "Runs on a double-click, usually to go back to the default size.",
          type: "() => void",
        },
        xstyle: {
          description:
            "StyleX styles that place the handle, such as `insetBlock`, `insetInlineEnd` and `width`.",
          type: 'Restyle<"ResizeHandle">',
          webOnly: true,
        },
      },
    },
  },
};
