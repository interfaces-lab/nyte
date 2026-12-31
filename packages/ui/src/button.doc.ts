import type { ComponentDoc } from "./doc.ts";

const variant = {
  description: "How much the button stands out from what's around it.",
  values: {
    ghost: "No fill until hovered. For most actions in toolbars, rows and headers.",
    outline: "A hairline border. For a secondary action beside a solid one.",
    solid: "A filled button. For the one main action in a view or dialog.",
    link: "Looks like inline text. For an action inside a sentence.",
  },
  default: "ghost",
} as const;

const size = {
  description:
    "The height of the button. Leave it out to take the size of the enclosing `ControlScope`, and set it only where a button differs from the controls beside it. Heights grow by 12px on touch screens.",
  values: {
    "2xs": "16px, for actions inside a dense row.",
    xs: "20px, for compact toolbars.",
    sm: "24px, for headers and panels.",
    md: "28px, the default outside a `ControlScope`.",
    lg: "32px, for forms, dialogs and a single prominent action.",
  },
  default: "md",
} as const;

const tone = {
  description: "Tints the button with an intent colour.",
  values: {
    neutral: "No tint.",
    primary: "The accent colour, for the main action.",
    success: "Green, for an action that confirms or completes.",
    warning: "Yellow, for an action that needs care.",
    danger: "Red, for an action that deletes or can't be undone.",
  },
  default: "neutral",
} as const;

const shared = {
  variant,
  size,
  tone,
  iconOnly: {
    description:
      "Shows only the icon, in a square button. The button then needs an `aria-label`, which also becomes its tooltip.",
    default: false,
  },
  icon: { description: "An icon before the label.", type: "IconName" },
  iconEnd: { description: "An icon after the label, such as a chevron.", type: "IconName" },
  children: { description: "The label. Optional only when `iconOnly` is set.", type: "ReactNode" },
  "aria-label": {
    description: "The accessible name of an icon-only button, shown as its tooltip.",
    type: "string",
  },
  xstyle: {
    description: "StyleX styles for the button's place in a layout, such as margin or width.",
    type: "ButtonLayout",
    webOnly: true,
  },
} as const;

export const doc: ComponentDoc<typeof import("./button.tsx")> = {
  status: "public",
  title: "Button",
  summary:
    "Starts an action when pressed. Use it for anything that changes state, opens something or submits a form. To go to another page, use a link.",
  guidance: {
    do: [
      "Give each view at most one `solid` button, for the action people came to take.",
      'Write labels as verbs that name the result, such as "Save changes" or "Delete chat".',
      "Set `loading` while the action runs, so the button can't be pressed twice.",
      "Explain a disabled button with `disabledReason`, which shows on hover.",
      "Match the size of the controls in the same row.",
      "Take the shape from the surface: wrap the surface in a `ControlScope`, which draws its buttons as pills or with corners.",
    ],
    dont: [
      "Don't use a button to navigate. Use `ButtonLink`, which renders a real link.",
      'Don\'t use `tone="danger"` for an action that can be undone. Save red for loss.',
      "Don't put more than one `solid` button side by side. Make the others `outline` or `ghost`.",
      "Don't build a toggle from a button. Use `Toggle`, which reports its pressed state.",
    ],
  },
  accessibility: [
    "Renders a native `button`, so Enter and Space press it and it joins the tab order.",
    "An icon-only button needs `aria-label`. The type requires it, and the label also shows as a tooltip.",
    "A loading button sets `aria-busy` and stays focusable, so focus isn't lost while the action runs.",
    "A button with `disabledReason` stays focusable, so keyboard and screen reader users can reach the reason.",
    "Every size keeps a hit area of at least 24px with a mouse and 44px on touch screens, even when the button looks smaller.",
  ],
  components: {
    Button: {
      summary: "A button that runs an action.",
      props: {
        ...shared,
        loading: {
          description: "Shows a spinner in place of the label and blocks presses until it clears.",
          default: false,
        },
        disabledReason: {
          description:
            "Why the button is disabled. It shows as a tooltip, and the button stays focusable so everyone can read it. Only applies with `disabled`.",
          type: "string",
        },
      },
    },
    ButtonLink: {
      summary:
        "A link that looks like a button. Use it when pressing goes somewhere instead of doing something.",
      props: {
        ...shared,
        href: { description: "Where the link goes.", type: "string", required: true },
      },
    },
    ButtonGroup: {
      summary:
        "Joins buttons into one segmented control, with shared edges and dividers between them. Use it for a few closely related actions.",
    },
    PickerTrigger: {
      summary:
        "An outlined button that shows the current value and a chevron. Use it to open a menu or popover that picks a value.",
      props: {
        width: {
          description: "How wide the trigger can grow before its value is cut off.",
          values: {
            standard: "Up to 180px.",
            wide: "Up to the full width of its container.",
          },
          default: "standard",
        },
      },
    },
    "SplitButton.Root": {
      summary:
        "Holds a main action and a menu of related ones in one joined control. Put a `SplitButton.Main` and a `SplitButton.MenuTrigger` inside it.",
    },
    "SplitButton.Main": {
      summary: "The main action of a split button. It takes every `Button` prop.",
    },
    "SplitButton.MenuTrigger": {
      summary:
        'The chevron that opens the menu of related actions. Wrap it in a `MenuTrigger`, and give it an `aria-label` such as "More save options".',
      props: {
        icon: { description: "The icon it shows.", type: "IconName", default: "chevron-down" },
        "aria-label": {
          description: "The accessible name, shown as a tooltip.",
          type: "string",
          required: true,
        },
      },
    },
  },
};
