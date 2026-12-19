import type { ComponentDoc } from "./doc.ts";

export const doc: ComponentDoc<typeof import("./row.tsx")> = {
  status: "public",
  title: "Row",
  summary:
    "One line of a list, such as a chat in the sidebar or a model in settings. It lays out an icon, a label, details and actions, and a click anywhere on it runs its main action.",
  guidance: {
    do: [
      "Put the row's main action on `Row.Primary`. It renders a `button`, or a link through `render`, and a click on the rest of the row runs it.",
      "Put other buttons in `Row.Actions`, beside `Row.Primary`. Clicks there don't run the main action.",
      'Set `revealActions` and `placement="overlay"` on `Row.Actions` in a dense list, so the actions cover the end of the row on hover instead of always taking room.',
      'Use `size="lg"` with `Row.Body` when each row has a description under its label.',
      "For a row that opens something, set `interactive` and `selected`, and `aria-current` on the selected row's `Row.Primary`.",
    ],
    dont: [
      "Don't put buttons, checkboxes or links inside `Row.Primary`. It's a `button`, and controls can't nest in one. Place them beside it in the row.",
      "Don't put the main click handler on `Row` itself. Put it on `Row.Primary`, so keyboard users reach it too.",
      "Don't expect `selected` alone to fill the row. Without `interactive` it only sets `data-selected`.",
      "Don't use rows for data with columns. Use `Table`.",
    ],
  },
  accessibility: [
    '`Row.Primary` is a `button` with `type="button"`, so it\'s in the tab order and Enter and Space run it.',
    "A click on the row's padding or text moves focus to `Row.Primary` and runs it. Clicks on other controls and in `Row.Actions` don't.",
    "A shift-click, or a click that ends a text selection, doesn't run the action, so people can copy the row's text.",
    "When `Row.Primary` has keyboard focus, the focus ring wraps the whole row.",
    "`revealActions` shows the actions while anything in the row has focus, so keyboard users can reach them. On touch screens they always show.",
    "`selected` changes only the look. Set `aria-current` or `aria-selected` on `Row.Primary` so screen readers know which row is current.",
  ],
  components: {
    Row: {
      summary:
        "The row. Put a `Row.Primary` inside it for the main action, and `Row.Actions` beside that for extra buttons.",
      props: {
        variant: {
          description: "Whether the row brings its own layout.",
          values: {
            list: "A flex row with padding, rounded corners and a minimum height. The default.",
            bare: "No layout or styles of its own, but the same click handling. For a row with its own design, such as a chat message.",
          },
          default: "list",
        },
        size: {
          description: "The minimum height of a `list` row.",
          values: {
            md: "28px with a mouse, for one line. The default.",
            lg: "32px with a mouse, plus padding above and below, for a label with a description under it.",
          },
          default: "md",
        },
        interactive: {
          description:
            "Fills the row on hover and while something in it has keyboard focus, and dims it when `Row.Primary` is disabled. Use it for rows that navigate or open something.",
          default: false,
        },
        selected: {
          description:
            "Marks the current row. It sets `data-selected`, and with `interactive` it also fills the row.",
          default: false,
        },
        revealActions: {
          description:
            "Hides `Row.Actions` until the row is hovered or has focus. On touch screens the actions always show.",
          default: false,
        },
        xstyle: {
          description:
            "StyleX styles for the row's layout, size, text, colour and cursor. A `bare` row takes any styles.",
          type: 'Restyle<"Row">',
          webOnly: true,
        },
      },
    },
    "Row.Primary": {
      summary:
        "The row's main action, a `button` that spans the row's content. Pass `render` to make it a link. Put the leading icon, label and meta inside it.",
    },
    "Row.Leading": { summary: "An icon or avatar at the start of the row." },
    "Row.Body": {
      summary: 'Stacks a `Row.Label` over a `Row.Description`. Use it with `size="lg"`.',
    },
    "Row.Label": {
      summary:
        "The row's name. It takes the free width and cuts off with an ellipsis. When it's cut off, hovering shows the whole name.",
    },
    "Row.Description": {
      summary:
        "A secondary line under the label, in a quieter colour. It cuts off with an ellipsis, and hovering shows the whole line.",
    },
    "Row.Meta": { summary: "A short fact at the end of the row, such as a time or a count." },
    "Row.Actions": {
      summary:
        "Extra buttons at the end of the row, beside `Row.Primary`. Clicks here don't run the main action.",
      props: {
        placement: {
          description: "Where the actions sit.",
          values: {
            inline: "In the row's flow, taking their own room.",
            overlay:
              "Over the end of the row, for dense lists. Pair it with `revealActions` on `Row`.",
          },
          default: "inline",
        },
      },
    },
    "Row.Backdrop": {
      summary:
        "A layer behind the row's content for a custom fill or highlight. Screen readers skip it.",
    },
  },
};
