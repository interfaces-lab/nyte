import type { ComponentDoc } from "./doc.ts";

export const doc: ComponentDoc<typeof import("./stack.tsx")> = {
  status: "public",
  title: "Stack",
  summary:
    "Lays out its children in a column or a row with the same space between each pair, such as the fields of a form or a line of buttons. Use it in place of a hand-written flex `div`. It works on the web and in React Native.",
  guidance: {
    do: [
      "Pick the gap by how closely the children belong together: `1` or `2` between parts of one thing, such as an icon and its label, and `3` or `4` between separate groups.",
      'Use `direction="row"` with `align="center"` for a line of controls of different heights.',
      'Use `justify="between"` to put a title at the start of a row and its actions at the end.',
      "Set `wrap` on a row that can run out of room, such as a list of tags, so it breaks onto more lines.",
    ],
    dont: [
      "Don't space children with their own margins. Set the stack's `gap`, so every pair gets the same space.",
      "Don't use a Stack for children that should line up in columns. Use `Grid`.",
    ],
  },
  accessibility: [
    "A plain `div` with no role. Screen readers read its children in source order, which is also the order they appear in.",
  ],
  components: {
    Stack: {
      summary:
        "A flex container. It passes other props, such as `role` and `aria-label`, to its `div`, or in React Native to React Strict DOM's `html.div`.",
      props: {
        direction: {
          description: "The way the children run.",
          values: {
            column: "Top to bottom. The default.",
            row: "From the start of the line to the end.",
          },
          default: "column",
        },
        gap: {
          description:
            "The space between children, in steps of the space scale. `2` is `space.s2`, 8px at the default scale.",
          type: "0 | 1 | 2 | 3 | 4 | 6",
          default: 2,
        },
        align: {
          description:
            "Where the children sit across the stack: left to right in a column, top to bottom in a row.",
          values: {
            start: "At the start.",
            center: "In the middle.",
            end: "At the end.",
            stretch: "Across the whole stack. The default.",
          },
          default: "stretch",
        },
        justify: {
          description: "Where the children sit along the stack when they don't fill it.",
          values: {
            start: "Together at the start. The default.",
            center: "Together in the middle.",
            end: "Together at the end.",
            between:
              "The first at the start, the last at the end, and the free space shared between them.",
          },
          default: "start",
        },
        wrap: {
          description:
            'Lets the children break onto more lines when they don\'t fit. Use it with `direction="row"`.',
          default: false,
        },
        xstyle: {
          description:
            "StyleX styles for the stack's place in a layout and its size, such as `flexGrow` or `maxWidth`.",
          type: 'Restyle<"Stack">',
          webOnly: true,
        },
      },
    },
  },
};
