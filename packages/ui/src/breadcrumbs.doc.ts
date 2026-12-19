import type { ComponentDoc } from "./doc.ts";

export const doc: ComponentDoc<typeof import("./breadcrumbs.tsx")> = {
  status: "public",
  title: "Breadcrumbs",
  summary:
    "A row of crumbs that shows where something sits, such as the folders above an open file, with a chevron between each pair. Each crumb can open a menu of what sits beside it.",
  guidance: {
    do: [
      "Make each crumb a `Breadcrumbs.Crumb`, and render it as a `MenuTrigger` or `Popover.Trigger` when it opens a list.",
      "Set `current` on the crumb for the open item, usually the last one.",
      'Use `size="sm"` in a bar under a tab strip, and the default `"md"` in a toolbar with other medium controls.',
      "Give the row a container that ends where the space does. Labels shorten with an ellipsis before they overflow.",
    ],
    dont: [
      "Don't add your own separators. Breadcrumbs puts a chevron between each pair of children.",
      "Don't use breadcrumbs for steps in a task. They show where something is, not what comes next.",
    ],
  },
  accessibility: [
    'A `nav`. Give it an `aria-label`, such as "Breadcrumb" or "File path".',
    "The chevrons are hidden from screen readers.",
    '`current` sets `aria-current="location"` on its crumb.',
    "A crumb whose label is cut off shows the whole label on hover. Set `title` on the crumb to show something else, such as the full path.",
  ],
  components: {
    Breadcrumbs: {
      summary: "The row. Its children are the crumbs. It takes a `nav`'s props.",
      props: {
        size: {
          description: "The text size and the size of each crumb's button.",
          values: {
            sm: "Small text and small buttons, for a bar of its own.",
            md: "Base text and medium buttons. The default.",
          },
          default: "md",
        },
        xstyle: {
          description:
            "StyleX styles for the row's place in a layout and its width, such as `flex`.",
          type: 'Restyle<"Breadcrumbs">',
          webOnly: true,
        },
      },
    },
    "Breadcrumbs.Crumb": {
      summary:
        "One crumb, a ghost `Button` sized by the row. It takes a button's props, such as `onClick` and `title`.",
      props: {
        icon: {
          description: "An icon before the label, such as the file's type.",
          type: "ReactNode",
        },
        current: {
          description:
            "Marks the crumb for the open item. Its label turns primary and medium weight.",
          default: false,
        },
      },
    },
  },
};
