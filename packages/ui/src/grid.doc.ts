import type { ComponentDoc } from "./doc.ts";

export const doc: ComponentDoc<typeof import("./grid.tsx")> = {
  status: "public",
  title: "Grid",
  summary:
    "Lays out its children in equal columns, such as a set of figures or cards. It fits as many columns as its width allows and moves children onto more rows as it narrows.",
  guidance: {
    do: [
      'Leave `columns` at `"auto"` and set `minWidth` to the narrowest width a child still reads well at. The grid fits as many columns as that allows.',
      "Set a number of `columns` when the content has a natural count, such as three figures side by side. On a narrow screen the grid still shows fewer columns rather than let one drop below `minWidth`.",
      "Use it for children of the same kind that read in any order, such as figures, cards or thumbnails.",
    ],
    dont: [
      "Don't use a Grid for data with headings and rows. Use `Table`.",
      "Don't set `minWidth` to 0 to keep fixed `columns` on one row. On a phone the columns get too narrow to read.",
    ],
  },
  accessibility: [
    "A plain `div` with no grid role. Screen readers read its children in source order, row by row, the order they appear in.",
  ],
  components: {
    Grid: {
      summary:
        "A CSS grid container with equal columns. It passes other props, such as `role` and `aria-label`, to its `div`.",
      props: {
        columns: {
          description:
            'How many columns to show. `"auto"` fits as many as `minWidth` allows. A number shows that many when each one can be at least `minWidth` wide, and fewer when the grid is narrower.',
          type: 'number | "auto"',
          default: "auto",
        },
        minWidth: {
          description:
            'The narrowest a column can be, in pixels or as a CSS length such as `"12rem"`. On a grid narrower than that, the one column takes the full width.',
          type: "number | string",
          default: 160,
        },
        gap: {
          description:
            "The space between rows and between columns, in steps of the space scale. `2` is `space.s2`, 8px at the default scale.",
          type: "0 | 0.5 | 1 | 1.5 | 2 | 3 | 4 | 6",
          default: 2,
        },
        xstyle: {
          description:
            "StyleX styles for the grid's place in a layout and its size, such as `gridColumn` or `maxWidth`.",
          type: 'Restyle<"Grid">',
          webOnly: true,
        },
      },
    },
  },
};
