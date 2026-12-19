import type { ComponentDoc } from "./doc.ts";

export const doc: ComponentDoc<typeof import("./toggle.tsx")> = {
  status: "public",
  title: "Toggle",
  summary:
    "A button that stays pressed until it's pressed again. Use it in a toolbar or header to turn a view or tool on and off, such as the terminal panel.",
  guidance: {
    do: [
      "Use a toggle for a state people switch while they work, such as a panel, a pin or a drawing tool.",
      'Use `indicator="glyph"` when the icon already shows the state, such as a panel icon drawn open or closed, so the toggle doesn\'t add a fill.',
      "Drive it with `pressed` and `onPressedChange` when the state lives elsewhere, such as whether the sidebar is open, so a shortcut and the toggle stay in step.",
      "Put toggles that pick one of a few views in a `ToggleGroup`, so they share a frame and one tab stop.",
    ],
    dont: [
      "Don't use a toggle for a setting on a settings page. Use `Switch`.",
      "Don't use a toggle for an action that runs once, such as refresh. Use `Button`.",
      'Don\'t swap the label between states, such as "Show terminal" and "Hide terminal". Name the thing, such as "Terminal", and let the pressed state say the rest.',
    ],
  },
  accessibility: [
    "Renders a native `button` with `aria-pressed`, so screen readers announce whether it's on.",
    "An icon-only toggle needs `aria-label`. The type requires it, and the label also shows as a tooltip.",
    "In forced colours mode a pressed toggle draws a system-colour border, since its fill doesn't show there.",
  ],
  components: {
    Toggle: {
      summary:
        "A button with a pressed state. Inside a `ToggleGroup`, give it a `value` and the group tracks which toggles are pressed.",
      props: {
        indicator: {
          description: "How the toggle shows that it's pressed.",
          values: {
            fill: "A fill behind the pressed toggle.",
            glyph:
              "No fill on hover or press. The glyph turns from secondary to primary, so the icon itself has to show the state.",
          },
          default: "fill",
        },
        size: {
          description: "The height of the toggle. Use the same size as the buttons beside it.",
          values: {
            "2xs": "16px, for controls inside a dense row.",
            xs: "20px, for compact toolbars.",
            sm: "24px, for headers, panels and toggle groups.",
            md: "28px, the default.",
            lg: "32px, for tool trays.",
            xl: "36px, for a single prominent toggle.",
          },
          default: "md",
        },
        tone: {
          description: "Tints the toggle with an intent colour.",
          values: {
            neutral: "No tint.",
            primary: "The accent colour.",
            success: "Green.",
            warning: "Yellow.",
            danger: "Red.",
          },
          default: "neutral",
        },
        pill: {
          description: "Fully rounded ends instead of the size's corner radius.",
          default: false,
        },
        iconOnly: {
          description:
            "Shows only the icon, in a square toggle. It then needs an `aria-label`, which also becomes its tooltip.",
          default: false,
        },
        icon: { description: "An icon before the label.", type: "IconName" },
        iconEnd: {
          description: "An icon after the label, such as a chevron. Hidden when `iconOnly` is set.",
          type: "IconName",
        },
        children: {
          description: "The label. Optional only when `iconOnly` is set.",
          type: "ReactNode",
        },
        "aria-label": {
          description: "The accessible name of an icon-only toggle, shown as its tooltip.",
          type: "string",
        },
        xstyle: {
          description: "StyleX styles for the toggle's place in a layout, such as margin or width.",
          type: "ButtonLayout",
          webOnly: true,
        },
      },
    },
  },
};
