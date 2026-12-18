import type { ComponentDoc } from "./doc.ts";

export const doc: ComponentDoc<typeof import("./skeleton.tsx")> = {
  status: "public",
  title: "Skeleton",
  summary:
    "Pulsing shapes that hold the place of content while it loads, laid out like the content they stand for, so nothing jumps when it arrives. It works on the web and in React Native.",
  guidance: {
    do: [
      "Arrange the skeletons like the content they stand for: the same widths, heights and gaps.",
      "Put the skeletons of one view in a `Skeleton.Group` with a `label` that says what is loading.",
      'Vary the widths of `"text"` skeletons, such as 92%, 84% and 61%, so they read as lines of a paragraph.',
    ],
    dont: [
      "Don't show a skeleton for content that's already on screen. Keep the old content until the new one arrives.",
      "Don't use a skeleton for a task with progress to report. Use `Meter` or `Spinner`.",
    ],
  },
  accessibility: [
    "Each `Skeleton` is hidden from screen readers.",
    '`Skeleton.Group` has `role="status"` and its `label` as its name, so screen readers announce that the view is loading.',
    "With reduced motion, skeletons don't pulse.",
  ],
  components: {
    Skeleton: {
      summary:
        "One shape. It takes a `div`'s props, or in React Native those of React Strict DOM's `html.div`, where `style` can set its corners.",
      props: {
        variant: {
          description: "The shape.",
          values: {
            text: "A rounded bar one line of small text high. The default.",
            block: "A rectangle with a card's corners, for an image, a card or a control.",
          },
          default: "text",
        },
        width: {
          description: 'The width, in pixels or as a CSS length such as `"60%"`.',
          type: "number | string",
          default: "100%",
        },
        height: {
          description:
            'The height, in pixels or as a CSS length. A `"text"` skeleton is 12px high unless you set it. Set it on every `"block"` skeleton.',
          type: "number | string",
        },
        xstyle: {
          description: "StyleX styles for the shape's place in a layout, such as a margin.",
          type: 'Restyle<"Skeleton">',
          webOnly: true,
        },
      },
    },
    "Skeleton.Group": {
      summary:
        "Holds the skeletons of one view. It appears 200ms after it mounts, so content that loads quickly never flashes a skeleton. It takes a `div`'s props.",
      props: {
        label: {
          description: 'What is loading, such as "Loading chat". Screen readers announce it.',
          type: "string",
          required: true,
        },
      },
    },
  },
};
