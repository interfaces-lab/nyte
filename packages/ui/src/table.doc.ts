import type { ComponentDoc } from "./doc.ts";

const align = {
  description: "Where the content sits in its column.",
  values: {
    start: "At the start, the default.",
    center: "In the middle.",
    end: "At the end. Use it for numbers, so their digits line up.",
  },
  default: "start",
} as const;

export const doc: ComponentDoc<typeof import("./table.tsx")> = {
  status: "public",
  title: "Table",
  summary:
    "Shows rows of data in columns. Each column keeps a readable width, the table scrolls sideways when they don't fit, and columns can be resized by dragging their edge.",
  guidance: {
    do: [
      'Use `variant="plain"` when the table is the whole body of a section or sits in a card. Keep the framed default for a table among other content, such as in a chat message.',
      'Set `align="end"` on both the `TableHead` and every `TableCell` of a number column.',
      'Use `tone="secondary"` for supporting columns, such as dates or status, so the column that names each row reads first.',
      "Wrap file paths in `TablePath`, so a narrow column breaks them between folder names.",
      "To make columns resizable, build the table with `useTable`, `tableFeatures`, `columnSizingFeature` and `columnResizingFeature`, which this module re-exports from TanStack Table. Put a `TableResizer` in each `TableHead`, and pass `table.getTotalSize()` as the Table's `width` once any column has a size.",
    ],
    dont: [
      "Don't expect a `TableHead` `width` to apply on its own. Column widths only apply when the `Table` has a `width`.",
      "Don't mark a row `interactive` unless it holds a button or link. The prop only adds the hover and focus fill.",
      "Don't wrap the table in a scrolling box of your own. It already scrolls sideways when its columns don't fit.",
      "Don't use a table for a list with one column. Use `Row` for that.",
    ],
  },
  accessibility: [
    "Renders native `table`, `thead`, `tbody`, `tfoot`, `tr`, `th` and `td` elements, so screen readers can move by row and by column.",
    "Give the table a name, with a `caption` inside it or an `aria-label` on `Table`, which passes it to the `table` element.",
    "`selected` only changes the fill. Show selection another way too, such as a checked checkbox in the row.",
    "`TableResizer` works with a mouse or touch only, and is hidden from assistive technology. Keep the default widths readable without it.",
  ],
  components: {
    Table: {
      summary:
        "The table and the scroll container around it. It sizes each column from its content, up to a width where text starts to wrap, unless `width` is set. Other props go to the `table` element.",
      props: {
        width: {
          description:
            "Fixes the table at this many pixels wide, with each column at its `TableHead` width. Long content then wraps anywhere. Leave it unset to size columns from their content.",
          type: "number",
        },
        fullWidth: {
          description:
            "Stretches the table to the width of its container. Otherwise it's only as wide as its columns.",
          default: false,
        },
        variant: {
          description: "How the table sets itself apart from what's around it.",
          values: {
            framed:
              "A ring around the table and a filled header and footer, for a table among other content such as prose.",
            plain:
              "Only the rules between rows, with the outer columns lined up with the text around them. For a table that is the whole body of a section or sits in a card.",
          },
          default: "framed",
        },
      },
    },
    TableHeader: {
      summary: "The header rows. Put a `TableRow` of `TableHead` cells inside.",
    },
    TableBody: {
      summary: "The rows of data. The last row has no rule under it.",
    },
    TableFooter: {
      summary:
        "Rows after the data, such as totals. Its cells have a rule above and medium-weight text, and a fill when the table is framed.",
    },
    TableRow: {
      summary: "One row of cells.",
      props: {
        interactive: {
          description:
            "Fills the row on hover and while something in it has focus, and hides the rules around it. For a row that holds a button or link.",
          default: false,
        },
        selected: {
          description:
            "Fills the row to show that it's selected. It only changes how the row looks.",
          default: false,
        },
      },
    },
    TableHead: {
      summary:
        "A column heading, in medium-weight secondary text. Put a `TableResizer` inside it to make the column resizable.",
      props: {
        align,
        width: {
          description:
            "The column's width in pixels. It only applies when the `Table` has a `width`.",
          type: "number",
        },
      },
    },
    TableCell: {
      summary: "One cell of data. In a `TableFooter` it takes the footer's rule and weight.",
      props: {
        align,
        tone: {
          description: "The colour of the cell's text.",
          values: {
            primary: "Primary text, for the values that matter most.",
            secondary: "Secondary text, for supporting values such as dates or status.",
          },
          default: "primary",
        },
      },
    },
    TablePath: {
      summary:
        "A file path that can wrap after each slash, so a narrow column breaks it between names instead of inside one. Copying the cell still copies the path unchanged.",
      props: {
        path: {
          description: "The path as the user knows it, such as `packages/ui/src/table.tsx`.",
          type: "string",
          required: true,
        },
      },
    },
    TableResizer: {
      summary:
        "The handle on the end edge of a column heading. Dragging it resizes the column, and double-clicking fits the column to its content without wrapping. Either one first fixes every column at its current width, so the others hold still.",
      props: {
        header: {
          description:
            "The TanStack Table header for this column, from a table built with `columnSizingFeature` and `columnResizingFeature`.",
          type: "ResizableHeader",
          required: true,
        },
      },
    },
  },
};
