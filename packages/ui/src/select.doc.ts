import type { ComponentDoc } from "./doc.ts";

const itemXstyle = {
  description:
    "StyleX styles for its place in a layout, limited to margin, flex and grid placement.",
  type: "StyleXStyles",
  webOnly: true,
} as const;

export const doc: ComponentDoc<typeof import("./select.tsx")> = {
  status: "public",
  title: "Select",
  summary:
    "Picks one value from a list. The trigger always shows the current value, so use it for form fields and settings. A long list can take a search field at the top of the popup.",
  guidance: {
    do: [
      "Pass `items` to `Select` so the trigger shows the chosen item's label instead of its raw value.",
      "Keep the list short enough to scan, or make it searchable: wrap `Select` in `SelectFilterProvider` and pass a `SelectSearch` to the `search` slot of `SelectContent`.",
      "Give each item of a searchable select a plain-text `label`, which is the text the search matches. Without one it matches all of the item's text, its description included.",
      "When a searchable list runs into the hundreds, pass `filter={null}` and the query's `value` and `onValueChange` to `SelectFilterProvider`, match with `useSelectFilter`, and render only the first matches plus the chosen item.",
      "Put a `SelectSeparator` inside the `SelectGroup` it starts, so it hides when the search filters out every item in the group or every group above it.",
      "Add a `description` to items whose labels alone don't explain the difference, such as permission modes.",
      "Set `alignItemWithTrigger={false}` on `SelectContent` when the list should open below the trigger instead of over it.",
      "Set `aria-invalid` on the trigger when the chosen value is no longer valid, such as a deleted branch.",
    ],
    dont: [
      "Don't use a select to run actions. Use `Menu`, whose items act when chosen.",
      "Don't use a select for two or three options that fit on screen. A `ToggleGroup` shows them all at once.",
      "Don't leave the trigger without a label. Pair it with a visible label or give it an `aria-label`.",
      "Don't use `variant=\"danger\"` on an item unless choosing it deletes something or can't be undone.",
      "Don't mount and unmount `SelectEmpty` or `SelectStatus` yourself. Keep them in the `search` slot and change their text, or screen readers miss the update.",
      "Don't use `Autocomplete` just to get a search field on a select. Use it when the field is the control, such as an inline picker inside a `Popover`.",
    ],
  },
  accessibility: [
    "Base UI gives the trigger the `combobox` role and the list the `listbox` role, and marks the chosen item as selected.",
    "Arrow keys move through the list, typing jumps to a matching item, Enter chooses and Escape closes. Focus returns to the trigger.",
    "Typing matches each item's `label`, so give items a plain-text `label` when their content isn't plain text.",
    "The trigger shows its invalid state with colour only. Explain the problem in text near the field as well.",
    "The trigger needs a name, from a visible label or an `aria-label`.",
    "Base UI marks filtering as a preview, so its behaviour may change. With a `SelectFilterProvider`, the trigger opens a dialog that holds the `searchbox` and the `listbox`. Opening with a click or the keyboard focuses the search, and the arrow keys move through the matches while focus stays there. Opening it by touch doesn't, so the on-screen keyboard stays hidden.",
    "Enter picks the highlighted match, and Space picks it while the search is empty. Tab closes the list and Shift+Tab returns focus to the trigger.",
    "`SelectSearch` requires an `aria-label`, since the popup has no visible label for it. Its clear button is hidden from screen readers and isn't focusable.",
    "`SelectEmpty` and `SelectStatus` announce their text to screen readers when it changes.",
  ],
  components: {
    Select: {
      summary:
        "Holds the chosen value and the open state. Put a `SelectTrigger` and a `SelectContent` inside it.",
    },
    SelectTrigger: {
      summary:
        "An outlined button that shows the current value and a chevron that turns when the list opens. Put a `SelectValue` inside it.",
      props: {
        size: {
          description: "The height of the trigger. Match the buttons and fields beside it.",
          values: {
            sm: "24px, for headers and dense panels.",
            md: "28px, the default.",
            lg: "32px, for forms and dialogs.",
            xl: "36px, for a prominent field. It also uses a larger chevron.",
          },
          default: "md",
        },
        width: {
          description: "How wide the trigger can grow before its value is cut off.",
          values: {
            standard: "Up to 180px.",
            wide: "Up to the full width of its container.",
          },
          default: "standard",
        },
        pill: {
          description:
            "Fully rounded ends instead of the size's corner radius. For a select that sits beside pill buttons.",
          default: false,
        },
        "aria-invalid": {
          description: "Marks the value as invalid. The trigger turns red to match.",
          type: 'boolean | "true" | "false" | "grammar" | "spelling"',
        },
        xstyle: {
          description:
            "StyleX styles for the trigger's place in a layout, such as margin or width.",
          type: "ButtonLayout",
          webOnly: true,
        },
      },
    },
    SelectValue: {
      summary:
        "Shows the chosen item's label inside the trigger. Pass `placeholder` for the text shown before anything is chosen, or a function as children to render the value yourself.",
    },
    SelectContent: {
      summary:
        "The popup that holds the items. It is at least as wide as the trigger, up to 320px wide and 384px tall, and shows scroll arrows when the items don't fit. With a `search` it holds a steady width of at least 280px, so it doesn't jump as the list narrows, and the items scroll with a scrollbar instead of arrows.",
      props: {
        search: {
          description:
            "What sits above the items and stays put while they scroll: a `SelectSearch`, then any `SelectStatus` or `SelectEmpty`. Needs a `SelectFilterProvider` around the `Select`.",
          type: "ReactNode",
        },
        side: {
          description:
            "Which side of the trigger the list opens on when it doesn't cover the trigger.",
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
          description: "How the list lines up with the trigger along that side.",
          values: {
            start: "Lines up the list's start edge with the trigger's.",
            center: "Centres the list on the trigger.",
            end: "Lines up the list's end edge with the trigger's.",
          },
          default: "start",
        },
        alignItemWithTrigger: {
          description:
            "Opens the list over the trigger with the chosen item on top of it, as macOS does. Set it to `false` to open the list below the trigger. It has no effect with a `search`, which always opens beside the trigger.",
          default: true,
        },
        sideOffset: {
          description: "The gap between the trigger and the list, in pixels. Defaults to 4.",
          type: "number | OffsetFunction",
        },
        collisionAvoidance: {
          description:
            "What the list does when it runs out of room. By default it flips to the opposite side and slides along the edge to stay on screen.",
          type: "CollisionAvoidance",
        },
        matchAnchorWidth: {
          description:
            "Makes the list exactly as wide as the trigger. Use it with item descriptions, which then wrap instead of widening the list.",
          default: false,
        },
        xstyle: {
          description: "StyleX styles for the popup's width, height, padding, layout and motion.",
          type: "StyleXStyles",
          webOnly: true,
        },
      },
    },
    SelectItem: {
      summary: "One option. A checkmark before the label marks the chosen one.",
      props: {
        description: {
          description: "A second line of secondary text under the label that explains the option.",
          type: "ReactNode",
        },
        variant: {
          description: "How the item reads against the others.",
          values: {
            default: "Primary text.",
            danger: "Red text and highlight, for an option that deletes or can't be undone.",
          },
          default: "default",
        },
        xstyle: itemXstyle,
      },
    },
    SelectGroup: {
      summary:
        "Groups related options. Give it a `SelectGroupLabel`. In a searchable select it hides, label included, when no item in it matches.",
    },
    SelectFilterProvider: {
      summary:
        "Makes the `Select` inside it searchable. Base UI marks it as a preview. Wrap the `Select` in it, pass a `SelectSearch` to the `search` slot of `SelectContent`, and keep the items as the content's children. It matches each item's `label` against the query, ignoring case, accents and punctuation.",
      props: {
        autoHighlight: {
          description:
            'Highlights the first match as people type, so Enter picks it. Set `false` to leave the highlight to the arrow keys, or `"always"` to highlight the first item before anything is typed.',
          type: 'boolean | "always"',
          default: true,
        },
        filter: {
          description:
            "Replaces the matching. It receives each item's text and the trimmed query, and keeps the item when it returns `true`. Pass `null` to render the matching items yourself, with the query in `value` and `onValueChange`.",
          type: "((text: string, query: string) => boolean) | null",
        },
        value: {
          description:
            "The search query, not the chosen value. It resets to an empty string once the list finishes closing.",
          type: "string",
        },
      },
    },
    SelectSearch: {
      summary:
        "The search field at the top of the popup: a 36px row with a search icon lined up with the checkmarks, the field lined up with the item labels, a divider below, and a button that clears the text once there is some.",
      props: {
        "aria-label": {
          description: 'The accessible name of the field, such as "Search fonts".',
          type: "string",
          required: true,
        },
        xstyle: {
          description: "StyleX styles for the field's place in a layout and its width.",
          type: "StyleXStyles",
          webOnly: true,
        },
      },
    },
    SelectEmpty: {
      summary:
        'The message shown in place of the items when nothing matches the search, such as "No fonts match". It renders nothing while there are matches.',
      props: { xstyle: itemXstyle },
    },
    SelectStatus: {
      summary:
        'A message about the items themselves, such as "Loading fonts…". It takes no space while it\'s empty.',
      props: { xstyle: itemXstyle },
    },
    SelectGroupLabel: {
      summary: "A small heading for a `SelectGroup`, read by screen readers as the group's name.",
      props: { xstyle: itemXstyle },
    },
    SelectSeparator: {
      summary: "A line between groups of options.",
      props: {
        inset: {
          description: "Starts the line at the item labels, past the checkmark column.",
          default: false,
        },
        xstyle: itemXstyle,
      },
    },
  },
};
