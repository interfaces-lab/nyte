import type { ComponentDoc } from "./doc.ts";

export const doc: ComponentDoc<typeof import("./toolbar.tsx")> = {
  status: "public",
  title: "Toolbar",
  summary:
    "A row of buttons and toggles that takes one tab stop, with arrow keys to move between them. Use it for a set of controls that act on one view, such as a panel header.",
  guidance: {
    do: [
      "Use a toolbar when a header holds several controls for the same view, so keyboard users can tab past all of them at once.",
      "Wrap every control in `Toolbar.Button`. Pass a `Toggle` or another control through `render` to put it in the arrow-key order.",
      'Name the toolbar with `aria-label`, such as "Layout".',
      "Group related controls in `Toolbar.Group` with their own `aria-label`, and split unrelated ones with `Toolbar.Separator`.",
    ],
    dont: [
      "Don't wrap one or two buttons in a toolbar. Lay them out side by side.",
      "Don't put a text field in a toolbar. `Toolbar` has no part for one, so it would sit outside the arrow-key order.",
      "Don't place a control in `Toolbar.Root` without `Toolbar.Button`. It won't join the arrow-key order.",
    ],
  },
  accessibility: [
    'Renders `role="toolbar"` with `aria-orientation`. The toolbar is one tab stop, and arrow keys move between its controls.',
    "Disabled buttons stay focusable, so keyboard users can still reach them and hear their names.",
    "Icon-only buttons and toggles in a toolbar still need `aria-label`.",
    '`Toolbar.Separator` renders `role="separator"`, so screen readers announce the break between sets.',
  ],
  components: {
    "Toolbar.Root": {
      summary:
        'The toolbar. It lays its controls out in a row, or in a column with `orientation="vertical"`.',
      props: {
        xstyle: {
          description: "StyleX styles for the toolbar's margin, flex placement and width.",
          type: 'Restyle<"Toolbar.Root">',
          webOnly: true,
        },
      },
    },
    "Toolbar.Group": {
      summary: "A set of related controls inside the toolbar, laid out like the root.",
      props: {
        xstyle: {
          description: "StyleX styles for the group's margin, flex placement and width.",
          type: 'Restyle<"Toolbar.Group">',
          webOnly: true,
        },
      },
    },
    "Toolbar.Separator": {
      summary: "A thin line between sets of controls, as tall as an icon.",
      props: {
        xstyle: {
          description: "StyleX styles for the separator's margin and flex placement.",
          type: 'Restyle<"Toolbar.Separator">',
          webOnly: true,
        },
      },
    },
    "Toolbar.Button": {
      summary:
        "A control in the toolbar's arrow-key order. Without `render` it's a `Button` and takes every `Button` prop. A disabled one stays focusable.",
      props: {
        render: {
          description:
            "The control to show in place of a `Button`, such as a `Toggle`. The toolbar's focus handling is merged onto it.",
          type: "ReactElement | ((props, state) => ReactElement)",
        },
      },
    },
  },
};
