import type { ComponentDoc } from "./doc.ts";

export const doc: ComponentDoc<typeof import("./divider.tsx")> = {
  status: "public",
  title: "Divider",
  summary:
    "A horizontal line that separates groups of content, such as the sections of a panel or a summary and the details under it. It works on the web and in React Native.",
  guidance: {
    do: [
      "Put a Divider between groups of a different kind, where a larger gap alone doesn't read as a break.",
      "Place it in a `Stack`. The stack's gap sets the space above and below the line.",
    ],
    dont: [
      "Don't put a Divider between every item of a list. Space shows the grouping with less noise.",
      "Don't use it in a menu or a toolbar. Use `MenuSeparator` or `Toolbar.Separator`, which fit those components' spacing.",
    ],
  },
  accessibility: [
    "An `hr`, which screen readers announce as a separator. Pass `aria-hidden` when the line is only decoration.",
  ],
  components: {
    Divider: {
      summary:
        "A 1px line in the default border colour that spans its container. It takes an `hr`'s props, or in React Native those of React Strict DOM's `html.hr`.",
      props: {
        xstyle: {
          description:
            "StyleX styles for the line's place in a layout, such as a margin to inset it.",
          type: 'Restyle<"Divider">',
          webOnly: true,
        },
      },
    },
  },
};
