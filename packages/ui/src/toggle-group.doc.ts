import type { ComponentDoc } from "./doc.ts";

export const doc: ComponentDoc<typeof import("./toggle-group.tsx")> = {
  status: "public",
  title: "Toggle group",
  summary:
    "Joins a few toggles in one pill-shaped frame. With one choice at a time it works as a segmented control, such as unified or split diffs. With `multiple`, each toggle is on or off by itself.",
  page: "toggle",
  guidance: {
    do: [
      "Use a single-choice group for a few views of the same content, such as unified and split diffs, or all problems, errors and warnings.",
      "Set `multiple` when the toggles are independent, such as which panels are open.",
      'Name the group with `aria-label`, such as "Diff view mode".',
      "Handle an empty array in `onValueChange`. Pressing the pressed toggle unpresses it, even in a single-choice group.",
      "Give every toggle in the group a `value` and the same `size`.",
    ],
    dont: [
      "Don't use a group for a long or changing list of options. Use a `Select`.",
      "Don't switch between whole panels of content with it. Use `Tabs`, which links each tab to its panel.",
      "Don't put a `Button` in a group. Every child should be a `Toggle`.",
    ],
  },
  accessibility: [
    'Renders `role="group"`. The group is one tab stop, and arrow keys move between its toggles, wrapping at the ends.',
    "Each toggle keeps `aria-pressed`, so screen readers announce which ones are on.",
    "The sliding fill is hidden from screen readers. In forced colours mode it's hidden too, and pressed toggles draw a system-colour border instead.",
    "The fill jumps instead of sliding when the user prefers reduced motion.",
  ],
  components: {
    ToggleGroup: {
      summary:
        "The frame around the toggles. It holds the pressed values in `value` or `defaultValue`, as an array even when only one can be pressed.",
      props: {
        multiple: {
          description:
            "Lets more than one toggle be pressed. Without it, one fill slides to whichever toggle is pressed.",
          default: false,
        },
        xstyle: {
          description: "StyleX styles for the group's margin, flex placement and width.",
          type: 'Restyle<"ToggleGroup">',
          webOnly: true,
        },
      },
    },
  },
};
