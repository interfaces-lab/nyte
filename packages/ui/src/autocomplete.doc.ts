import type { ComponentDoc } from "./doc.ts";

const placedXstyle = {
  description:
    "StyleX styles for its place in a layout, limited to margin, flex and grid placement.",
  type: "StyleXStyles",
  webOnly: true,
} as const;

export const doc: ComponentDoc<typeof import("./autocomplete.tsx")> = {
  status: "public",
  title: "Autocomplete",
  summary:
    "Picks one value from a long list by typing to narrow it down. The trigger shows the current value and opens a popup with a search field above the list.",
  guidance: {
    do: [
      "Use it for a searchable list inside another popup, such as a branch switcher in a `Popover`, or when the search field is the control. To pick a setting's value from a long list, such as a font, use a `Select` with `SelectFilterProvider`, which keeps the select's trigger and checkmark column.",
      "Pass `items` to `Autocomplete` and render the list from a function child of `AutocompleteList`, so only matching items show.",
      "For grouped items, pass the groups as `items`, give each `AutocompleteGroup` its own `items`, and render them with `AutocompleteCollection`.",
      "Set `autoHighlight` so Enter picks the first match, and pass `limit` when the list runs into the hundreds.",
      'To put the search inside another popup, such as a `Popover`, set `inline` and `open` on `Autocomplete` and `variant="inline"` on the input, list and items.',
    ],
    dont: [
      "Don't use it for actions. Use `Command` for a palette of commands, or a `Menu` with `MenuFilterProvider`.",
      "Don't mix the `popup` and `inline` variants in one autocomplete.",
      "Don't mount and unmount `AutocompleteEmpty` or `AutocompleteStatus`. Keep them in place and change their text, or screen readers miss the update.",
      "Don't use the placeholder as the field's label. Give `AutocompleteInput` an `aria-label`.",
    ],
  },
  accessibility: [
    "Base UI gives the input the `combobox` role and the list the `listbox` role. Focus stays in the input while the arrow keys move the highlight.",
    "Enter picks the highlighted item, Escape closes the popup and focus returns to the trigger.",
    "`AutocompleteEmpty` and `AutocompleteStatus` announce their text to screen readers when it changes.",
    'The trigger only shows the value, so give it an `aria-label` that names the field, such as "Font".',
    "`AutocompleteClear` has no content of its own. Give it an icon, and an `aria-label`, which the type requires.",
  ],
  components: {
    Autocomplete: {
      summary:
        "Holds the chosen value, the search text and the open state. By default it filters `items` against the search text.",
    },
    AutocompleteTrigger: {
      summary:
        "An outlined button with a chevron that opens the popup. Its children are the value it shows.",
      props: {
        width: {
          description: "How wide the trigger can grow before its value is cut off.",
          values: {
            standard: "Up to 180px.",
            wide: "Up to the full width of its container.",
          },
          default: "standard",
        },
        xstyle: {
          description:
            "StyleX styles for the trigger's place in a layout, such as margin or width.",
          type: "ButtonLayout",
          webOnly: true,
        },
      },
    },
    AutocompleteContent: {
      summary:
        "The popup, 280px wide and up to 320px tall. Put an `AutocompleteInput` first, then the list and its messages.",
      props: {
        side: {
          description: "Which side of the trigger the popup opens on.",
          values: {
            top: "Above the trigger.",
            bottom: "Below the trigger.",
            left: "Left of the trigger.",
            right: "Right of the trigger.",
            "inline-start": "Before the trigger in the reading direction.",
            "inline-end": "After the trigger in the reading direction.",
          },
          default: "bottom",
        },
        align: {
          description: "How the popup lines up with the trigger along that side.",
          values: {
            start: "Lines up the popup's start edge with the trigger's.",
            center: "Centres the popup on the trigger.",
            end: "Lines up the popup's end edge with the trigger's.",
          },
          default: "start",
        },
        sideOffset: {
          description: "The gap between the trigger and the popup, in pixels. Defaults to 4.",
          type: "number | OffsetFunction",
        },
        xstyle: {
          description: "StyleX styles for the popup's width, height, padding, layout and motion.",
          type: "StyleXStyles",
          webOnly: true,
        },
      },
    },
    AutocompleteInput: {
      summary: "The search field. Typing in it narrows the list.",
      props: {
        variant: {
          description: "Where the field sits.",
          values: {
            popup: "A 36px field with a divider below, for the top of `AutocompleteContent`.",
            inline:
              "A row-height field without a divider, for an autocomplete inside another popup.",
          },
          default: "popup",
        },
        xstyle: {
          description: "StyleX styles for the field's place in a layout and its width.",
          type: "StyleXStyles",
          webOnly: true,
        },
      },
    },
    AutocompleteList: {
      summary:
        "Holds the items and scrolls when they don't fit. Pass a function as children to render each matching item.",
      props: {
        variant: {
          description: "Where the list sits.",
          values: {
            popup: "Scrolls inside `AutocompleteContent`, with space above and below the items.",
            inline:
              "Fills the rest of the popup it sits in, with items reaching close to its edges.",
          },
          default: "popup",
        },
        xstyle: placedXstyle,
      },
    },
    AutocompleteItem: {
      summary: "One option. A checkmark at the end of the row marks the chosen one.",
      props: {
        variant: {
          description: "Where the item sits. Match the list's variant.",
          values: {
            popup: "A full-width row with a small checkmark.",
            inline: "A rounded row sized like a `Menu` item.",
          },
          default: "popup",
        },
        xstyle: placedXstyle,
      },
    },
    AutocompleteGroup: {
      summary:
        "Groups related options. Pass the group's own `items` and render them with `AutocompleteCollection`.",
    },
    AutocompleteCollection: {
      summary: "Renders the matching items of the group it sits in, from a function child.",
    },
    AutocompleteGroupLabel: {
      summary: "A small heading for an `AutocompleteGroup`.",
      props: { xstyle: placedXstyle },
    },
    AutocompleteSeparator: {
      summary: "A line between groups.",
      props: { xstyle: placedXstyle },
    },
    AutocompleteEmpty: {
      summary:
        'The message shown when nothing matches the search, such as "No branches match". It takes no space while the list has items.',
      props: { xstyle: placedXstyle },
    },
    AutocompleteStatus: {
      summary:
        'A message about the list itself, such as "Loading branches…". It takes no space while it\'s empty.',
      props: { xstyle: placedXstyle },
    },
    AutocompleteClear: {
      summary: "A button that clears the chosen value. It has a hit area of at least 28px.",
      props: {
        "aria-label": {
          description: 'The accessible name, such as "Clear model".',
          type: "string",
          required: true,
        },
        xstyle: placedXstyle,
      },
    },
  },
};
