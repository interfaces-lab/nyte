import type { ComponentDoc } from "./doc.ts";

const frameVariants = {
  raised:
    "An elevated fill, a hairline border and a small shadow. For fields in forms and dialogs.",
  lifted: "A fainter border and a deeper shadow. For a field on a tinted card or tray.",
  quiet: "A translucent muted fill with no shadow. For search and filter fields in sidebars.",
  code: "Monospace text on the base background. For keys, commands and paths. The placeholder stays in the sans font.",
  ghost:
    "No fill, border or focus ring, but the same height and padding. For a field inside a frame drawn by something else.",
} as const;

const size = {
  description:
    "The height of the field. Use the same size as the buttons beside it, so their heights line up. Leave it out to take the size of the enclosing `ControlScope`. Touch screens add 12px to each size.",
  values: {
    sm: "24px, for dense panels and inline edits.",
    md: "28px, the default outside a `ControlScope`.",
    lg: "32px, for forms and dialogs.",
    xl: "36px, for a single prominent field.",
  },
  default: "md",
} as const;

const state = {
  description:
    "The field's state. You can also set `disabled` or `aria-invalid` directly, which gives the same look.",
  values: {
    default: "Editable, with no error.",
    invalid: "Red text, fill and border, and sets `aria-invalid`.",
    disabled: "Dimmed, and disables the field.",
  },
} as const;

const focusRing = {
  description:
    "Shows a focus ring when the field gets keyboard focus. Turn it off only where focus is plain without it, such as a rename field that opens focused.",
  default: true,
} as const;

export const doc: ComponentDoc<typeof import("./input.tsx")> = {
  status: "public",
  title: "Input",
  summary:
    "Text fields. `Input` takes one line, `Textarea` takes several and grows as people type, and `InputGroup` puts icons and buttons in the same frame as an `Input`.",
  guidance: {
    do: [
      "Give every field a label. Use a visible `label` element in forms, and `aria-label` only where the context names the field, such as a search field with a search icon.",
      "Use `Textarea` for text that can run past one line, such as a comment or a commit message.",
      "Put a button, toggle or shortcut hint that belongs to the field inside an `InputGroup` with the `Input`, so they share one frame.",
      'Set `state="invalid"` and point `aria-describedby` at the error message, so the field and the reason are read together.',
      'Use `variant="code"` for API keys, commands and paths.',
      "Use `PasswordField` for a password, API key or other secret. It masks the value and adds the button that shows it.",
      "Let a field take its row's shape from the enclosing `ControlScope`: in a pill scope `Input` and `InputGroup` have round ends like the buttons beside them. A `Textarea` keeps its corners.",
    ],
    dont: [
      "Don't use the placeholder as the label. It disappears once someone types.",
      "Don't set `variant`, `size`, `icon` or `focusRing` on an `Input` inside an `InputGroup`. The input ignores them and takes the group's.",
      "Don't use `ghost`, `bare` or `focusRing={false}` unless something else shows where focus is.",
      "Don't use an `Input` for a number with a fixed range. Use `NumberField`, which steps with the arrow keys and stops at `min` and `max`.",
    ],
  },
  accessibility: [
    "Renders a native `input` or `textarea`, so labels, autofill and form validation work as they do in plain HTML.",
    "The field has no label of its own. Pair it with a `label` element, or give it `aria-label` or `aria-labelledby`.",
    '`state="invalid"` sets `aria-invalid`. Link the error text with `aria-describedby` yourself.',
    "Keyboard focus draws a focus ring. A click draws a darker border instead.",
    "On touch screens the text renders at 16px or more, so mobile Safari doesn't zoom the page when the field gets focus.",
    "`ghost`, `bare` and `focusRing={false}` draw no focus ring, so show focus some other way.",
  ],
  components: {
    Input: {
      summary:
        "A one-line text field. Inside an `InputGroup` it drops its own frame and fills the space beside the group's other content.",
      props: {
        variant: {
          description: "How the field is framed.",
          values: {
            ...frameVariants,
            bare: "Only the text, with no frame, padding or icon. For editing text in place, such as a title.",
          },
          default: "raised",
        },
        size,
        state: {
          ...state,
          description: `${state.description} Inside an \`InputGroup\`, the group's \`state\` applies unless the input sets its own.`,
        },
        icon: {
          description:
            "An icon at the start of the field, such as a search glass. `bare` doesn't show it.",
          type: "IconName",
        },
        focusRing,
        xstyle: {
          description: "StyleX styles for the field's margin, flex placement, width and font.",
          type: 'Restyle<"Input">',
          webOnly: true,
        },
      },
    },
    InputGroup: {
      summary:
        "One field frame that holds an `Input` with other content, such as an icon, a search option `Toggle` or a `Kbd` hint. A click on the frame's padding focuses the input.",
      props: {
        variant: {
          description: "How the frame is drawn.",
          values: frameVariants,
          default: "raised",
        },
        size: { ...size, description: "The height of the frame. The `Input` inside takes it." },
        state: {
          ...state,
          description:
            "The state of the `Input` inside. `invalid` sets its `aria-invalid` and `disabled` disables it.",
        },
        focusRing,
        xstyle: {
          description:
            "StyleX styles for the frame's margin, flex placement, width, inset and display.",
          type: 'Restyle<"InputGroup">',
          webOnly: true,
        },
      },
    },
    Textarea: {
      summary:
        "A text field for several lines. It starts at the size's minimum height, grows with its content up to 12 lines, then scrolls. People can't resize it by hand.",
      props: {
        variant: {
          description: "How the field is framed.",
          values: {
            ...frameVariants,
            bare: "Only the text, with no frame or padding. For a field inside a card that already frames it.",
          },
          default: "raised",
        },
        size: {
          description:
            "The text size, padding, corner radius and starting height. Use the same size as the inputs around it.",
          values: {
            sm: "56px tall to start, with small text.",
            md: "80px tall to start. The default.",
            lg: "96px tall to start.",
            xl: "112px tall to start.",
          },
          default: "md",
        },
        state,
        focusRing,
        xstyle: {
          description: "StyleX styles for the field's margin, flex placement, width and font.",
          type: 'Restyle<"Textarea">',
          webOnly: true,
        },
      },
    },
  },
};
