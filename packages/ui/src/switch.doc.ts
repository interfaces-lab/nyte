import type { ComponentDoc } from "./doc.ts";

export const doc: ComponentDoc<typeof import("./switch.tsx")> = {
  status: "public",
  title: "Switch",
  summary:
    "Turns a setting on or off, and the change applies at once. Use it in settings pages and option lists.",
  guidance: {
    do: [
      "Use a switch when the change takes effect right away, such as turning on a provider or an MCP server.",
      "Use `SwitchField` in a settings list. The label and description sit at the start of the row and the switch lines up at the end.",
      'Name a bare `Switch` after what it turns on, such as "Use Anthropic", not "Enabled".',
      "Disable the switch while a change that can fail is saving, so it can't be flipped again before the first one lands.",
    ],
    dont: [
      "Don't use a switch in a form that saves on submit. Use `Checkbox`.",
      "Don't use a switch to pick between two named options, such as unified and split diffs. Use a `ToggleGroup`.",
      "Don't use a switch in a toolbar to show or hide a panel. Use `Toggle`.",
    ],
  },
  accessibility: [
    'Renders `role="switch"` with `aria-checked`. Space toggles it.',
    "`Switch` requires `label`, which becomes its `aria-label`. `SwitchField` names it from the visible label and links the description.",
    "The track is 30 by 18px with a hit area at least 24px tall. On touch screens it grows to 48 by 28px with a 44px hit area.",
    "Clicking a `SwitchField` label toggles the switch, but a shift-click or a click that ends a text selection doesn't.",
    "The thumb slides without animation when the user prefers reduced motion.",
  ],
  components: {
    Switch: {
      summary:
        "A switch with no visible label. Use it where the text beside it is laid out separately, such as a row with its own title.",
      props: {
        label: {
          description:
            "The accessible name, set as `aria-label`. It isn't shown, so the visible text near the switch should say the same.",
          type: "string",
          required: true,
        },
        xstyle: {
          description: "StyleX styles for the switch's margin and flex placement.",
          type: 'Restyle<"Switch">',
          webOnly: true,
        },
      },
    },
    SwitchField: {
      summary:
        "A switch at the end of a row, with a visible label and an optional description at the start. The whole row is clickable.",
      props: {
        label: {
          description: "The visible label. It also names the switch.",
          type: "string",
          required: true,
        },
        description: {
          description: "A quieter line under the label, linked to the switch as its description.",
          type: "string",
        },
        id: {
          description: "The switch's `id`. A generated one is used when left out.",
          type: "string",
        },
        xstyle: {
          description: "StyleX styles for the row's margin, flex placement, width and display.",
          type: 'Restyle<"SwitchField">',
          webOnly: true,
        },
      },
    },
  },
};
