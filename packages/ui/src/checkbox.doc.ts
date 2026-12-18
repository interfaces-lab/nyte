import type { ComponentDoc } from "./doc.ts";

const shared = {
  size: {
    description: "The size of the box. The hit area stays at least 24px either way.",
    values: {
      md: "14px, or 18px on touch screens. The default.",
      lg: "16px, or 20px on touch screens.",
    },
    default: "md",
  },
  attention: {
    description:
      "Marks the box as needing another look, with a yellow border and a dot. Set it only on an unchecked box. Nyte uses it for a file that changed after it was marked viewed.",
    default: false,
  },
} as const;

export const doc: ComponentDoc<typeof import("./checkbox.tsx")> = {
  status: "public",
  title: "Checkbox",
  summary:
    "Marks an item as chosen or done, or shows that only some of a set are. Use it to pick items, such as files to stage, or for an option that applies when a form is saved.",
  guidance: {
    do: [
      "Use `CheckboxField` when the option needs a visible label. It links the label and the description to the box.",
      'Use a bare `Checkbox` in a row or table where the row already shows the item, and name it with `aria-label`, such as "Stage src/app.ts".',
      "Set `indeterminate` on a parent box when only some of its children are checked.",
      'Write the label as the thing that\'s true when checked, such as "Stream tool output".',
    ],
    dont: [
      "Don't use a checkbox for a setting that applies the moment it changes. Use `Switch`.",
      "Don't use checkboxes for one choice among a few. Use a `ToggleGroup` or a `Select`.",
      'Don\'t use `attention` for an error. It means "look at this again", such as a file that changed since it was reviewed.',
      "Don't put a checkbox inside `Row.Primary`. It's a button, and controls can't nest in one. Put the checkbox in `Row.Leading` beside it.",
    ],
  },
  accessibility: [
    'Renders `role="checkbox"` with `aria-checked`, which is `"mixed"` while `indeterminate` is set. Space toggles it.',
    "The box keeps a hit area of at least 24px, and 44px on touch screens, though it draws smaller.",
    "A bare `Checkbox` has no name. Give it `aria-label` or `aria-labelledby`. `CheckboxField` names it from `label` and describes it with `description`.",
    "Clicking a `CheckboxField` label toggles the box, but a shift-click or a click that ends a text selection doesn't, so people can copy the label.",
    "`attention` shows only as colour and a dot. Say what it means in the box's name, too.",
  ],
  components: {
    Checkbox: {
      summary:
        "A checkbox with no label of its own. Use it where the row or column around it says what it controls.",
      props: {
        ...shared,
        xstyle: {
          description: "StyleX styles for the box's margin and flex placement.",
          type: 'Restyle<"Checkbox">',
          webOnly: true,
        },
      },
    },
    CheckboxField: {
      summary:
        "A checkbox with its label beside it and an optional description under the label. The whole row is clickable.",
      props: {
        ...shared,
        label: {
          description: "The visible label. It also names the box.",
          type: "string",
          required: true,
        },
        description: {
          description: "A quieter line under the label, linked to the box as its description.",
          type: "string",
        },
        id: {
          description: "The box's `id`. A generated one is used when left out.",
          type: "string",
        },
        xstyle: {
          description: "StyleX styles for the row's margin, flex placement, width and display.",
          type: 'Restyle<"CheckboxField">',
          webOnly: true,
        },
      },
    },
  },
};
