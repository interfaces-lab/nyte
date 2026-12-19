import type { ComponentDoc } from "./doc.ts";

const xstyle = {
  description:
    "StyleX styles for its place in a layout, limited to margin, flex and grid placement.",
  type: "StyleXStyles",
  webOnly: true,
} as const;

export const doc: ComponentDoc<typeof import("./listbox.tsx")> = {
  status: "public",
  title: "Listbox",
  summary:
    "A list of options that stays on screen, where people choose one item or several, such as the files to include or a member to assign. Focus moves into the list, and arrow keys, typing and Shift ranges choose from it.",
  guidance: {
    do: [
      "Use it when the options are the content of the view and people should see them all while choosing, such as which files to stage or which labels to apply.",
      'Set `multiple` to let people choose several items. Each click toggles one item, and Shift-click or Shift with the arrow keys chooses a range. Set `multiple="opt-in"` when a click should replace the choice and Cmd or Ctrl-click adds to it, as in a file manager.',
      'Show how many are chosen next to the label when the list scrolls, such as "3 of 12 selected", so choices out of view aren\'t missed.',
      "Name the list with a `ListboxLabel`, or with `aria-label` on `ListboxList` when a heading nearby already names it.",
      "Keep item values stable, such as an ID, and give an item a plain-text `label` when its content isn't plain text, so typing finds it.",
      "Set a `maxHeight` in `xstyle` on `ListboxList` to fit the space. By default it scrolls past 320px.",
      "Hold the value in state and save it yourself. It doesn't submit with a form or report to a form field.",
    ],
    dont: [
      "Don't use it for a form field or setting that shows its current value in a line. Use `Select`, which takes one row until it opens and submits with a form.",
      "Don't use it for two to four options that fit in a row. Use a `ToggleGroup`.",
      "Don't use it to run actions. Use a `Menu`, whose items act when chosen.",
      "Don't use it for a choice that reads best with each option's whole explanation or a preview beside it, such as a theme picker. Use a radio group.",
      "Don't use it for suggestions under a text field. That's an `Autocomplete`, where focus stays in the field.",
      "Don't put buttons, links or fields inside an item. Screen readers read an item as plain text, so they can't reach them.",
      "Don't build on it where its API can't change under you. Base UI marks Listbox as a preview, so its props may change before it's stable.",
    ],
  },
  accessibility: [
    'The list has `role="listbox"`, with `aria-multiselectable` when `multiple` is set, and each item `role="option"` with `aria-selected`.',
    "The list is one tab stop. Arrow keys, Home and End move between items, typing jumps to a matching item, and Space or Enter chooses. Disabled items still take focus, so people can read them.",
    "Keyboard focus draws a ring around the list and a fill on the focused item. In forced colours the item gets a system-colour outline.",
    "An item's `description` is its accessible description, so screen readers read the label first and the description after it.",
    "The chosen state is a checkmark, not colour alone.",
  ],
  components: {
    Listbox: {
      summary:
        "Holds the chosen value in `value` or `defaultValue`, an array when `multiple` is set. It draws nothing itself. Put a `ListboxLabel` and a `ListboxList` inside it, and lay them out with a `Stack`.",
    },
    ListboxLabel: {
      summary:
        "A visible name for the list, linked to it for screen readers. Clicking it moves focus into the list.",
      props: { xstyle },
    },
    ListboxList: {
      summary:
        "The framed list that holds the items. It scrolls when they don't fit and draws a focus ring while it has keyboard focus.",
      props: {
        xstyle: {
          description: "StyleX styles for the list's place in a layout, its width and its height.",
          type: 'Restyle<"ListboxList">',
          webOnly: true,
        },
      },
    },
    ListboxItem: {
      summary:
        "One option, with a checkmark before its label when chosen. Give it a `value`, and a `label` for typing to match when its content isn't plain text.",
      props: {
        description: {
          description: "A second line of secondary text under the label that explains the option.",
          type: "ReactNode",
        },
        xstyle,
      },
    },
    ListboxGroup: {
      summary: "Groups related items. Give it a `ListboxGroupLabel`.",
      props: { xstyle },
    },
    ListboxGroupLabel: {
      summary: "A small heading for a `ListboxGroup`, read by screen readers as the group's name.",
      props: { xstyle },
    },
  },
};
