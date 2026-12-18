import type { ComponentDoc } from "./doc.ts";

export const doc: ComponentDoc<typeof import("./chart.tsx")> = {
  status: "public",
  title: "Chart",
  summary:
    "Small charts that sit beside the figures they explain. `BarChart` draws stacked bars over a run of periods, such as days of a week. `Sparkline` draws a trend line small enough to sit in a line of text.",
  guidance: {
    do: [
      'Give `BarChart` a `label` that says what is measured and over what period, such as "Daily token usage this week".',
      'Pass a `format` that adds the unit, so 1200 reads as "1,200 tokens". The readout shows every value through it.',
      "Leave `tint` off a series that only gives context, such as last week in a comparison. It draws in a quiet neutral fill, so the tinted series stands out as the answer.",
      "To compare two periods, give each period its own buckets and put zero in the other series' place. Each series is then named above its first bar.",
      "Write the number that matters in text beside the chart. The bars show the shape, and the readout only opens on hover.",
    ],
    dont: [
      "Don't pass negative values. The bars stack up from zero, and the readout skips any value that isn't above zero.",
      "Don't reuse a bucket `key`. The axis looks up each label by key, so a repeated key shows the wrong label.",
      "Don't use `Sparkline` for values that move a little around a large number. Its scale starts at zero, so the line looks flat.",
      "Don't put a `label` on a `Sparkline` whose number is already written beside it. Without a label it's hidden from screen readers, which is what you want there.",
    ],
  },
  accessibility: [
    "`BarChart` is one image, named by `label`. Screen readers don't read its bars or readout, so write the figures that matter in text nearby.",
    "The readout opens on pointer hover only. There is no way to reach single bars with the keyboard.",
    "`Sparkline` with a `label` is an image with that name. Without one it's hidden from assistive technology.",
  ],
  components: {
    BarChart: {
      summary:
        "Stacked bars, one per bucket, that fill the width of their container. Hovering a bar opens a readout with each series' value, and a total when more than one series has a value.",
      props: {
        label: {
          description:
            'What the chart shows, such as "Daily token usage this week". It becomes the chart\'s accessible name.',
          type: "string",
          required: true,
        },
        series: {
          description:
            'The layers stacked in each bar, from the bottom up. Each `ChartSeries` has a `key` that\'s unique among the series, a `label` that names it, and an optional `tint`, a hue such as "blue". Leave `tint` off for a series that gives context, and it draws in a quiet neutral fill. With two or more series, each is named above the first bar where it has a value.',
          type: "readonly ChartSeries[]",
          required: true,
        },
        buckets: {
          description:
            "The bars, from left to right. Each `ChartBucket` has a `key` that's unique among the buckets, a `label` shown on the axis and as the readout's title, and `values`, one number per series in the same order as `series`. A missing value counts as zero.",
          type: "readonly ChartBucket[]",
          required: true,
        },
        format: {
          description:
            'Turns a value into the text the readout shows, with its unit, such as "1,200 tokens".',
          type: "(value: number) => string",
          required: true,
        },
        height: {
          description:
            "The height of the bars in pixels. The axis labels and series names sit outside it.",
          type: "number",
          default: 88,
        },
        ticks: {
          description:
            "The most bucket labels the axis shows. It shows fewer when they would collide at the chart's width, and always keeps the first and the last.",
          type: "number",
          default: 5,
        },
        xstyle: {
          description: "StyleX styles for the chart's place in a layout, such as margin or width.",
          type: 'Restyle<"BarChart">',
          webOnly: true,
        },
      },
    },
    Sparkline: {
      summary:
        "A thin line through a few values, for a trend beside a number. It draws in the secondary text colour unless it has a `tint`.",
      props: {
        values: {
          description:
            "The points, from left to right, spaced evenly across the width. The scale runs from zero at the bottom to the largest value at the top.",
          type: "readonly number[]",
          required: true,
        },
        tint: {
          description: 'The line\'s hue, such as "blue".',
          type: "Tint",
        },
        label: {
          description:
            'Names the trend for screen readers, such as "Requests per day, rising". Without it the line is hidden from them.',
          type: "string",
        },
        width: { description: "The width in pixels.", type: "number", default: 72 },
        height: { description: "The height in pixels.", type: "number", default: 20 },
        xstyle: {
          description:
            "StyleX styles for the sparkline's place in a layout, such as margin. Set its size with `width` and `height`.",
          type: 'Restyle<"Sparkline">',
          webOnly: true,
        },
      },
    },
  },
};
