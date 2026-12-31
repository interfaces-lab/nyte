import type { ComponentDoc } from "./doc.ts";

export const doc: ComponentDoc<typeof import("./kbd.tsx")> = {
  status: "public",
  title: "Kbd",
  summary:
    "Shows a keyboard shortcut as its keys. Use it in menus, rows and hints wherever an action has a shortcut. It works on the web and in React Native.",
  guidance: {
    do: [
      'Pass each key as its own entry in `keys`, such as `["⌘", "K"]`. Kbd draws them side by side, without a plus sign.',
      'Pass the keys of the platform the user is on, such as `"⌘"` on macOS and `"Ctrl"` elsewhere.',
      'Use `variant="plain"` at the end of a menu item or list row, where a filled shortcut would compete with the label.',
      'Use `variant="keycap"` where the shortcut itself is the point, such as a hint that teaches it.',
      "Set `inverted` when the keys sit on a strong fill, such as a solid button, so they stay readable.",
    ],
    dont: [
      "Don't place a Kbd in a tooltip yourself. Pass the keys to the `shortcut` prop of `TooltipContent`.",
      "Don't use Kbd for text that isn't a key, such as a menu path or a command name.",
      "Don't use `held` for emphasis. It means the keys are pressed right now.",
      "Don't count on `disabled` to turn the shortcut off. It only dims the keys.",
    ],
  },
  accessibility: [
    "Renders a native `kbd` element.",
    "On the web, the keys ⌘, ↑, ↓ and ↵ draw as icons and keep the character as their accessible name. Every other key, and every key in React Native, is plain text.",
    "Kbd only shows a shortcut. Set `aria-keyshortcuts` on the control it triggers, so assistive technology can announce it there.",
  ],
  components: {
    Kbd: {
      summary: "One shortcut, drawn on one fill, as a row of key caps or as plain text.",
      props: {
        keys: {
          description: "The keys to press, in order, one entry per key.",
          type: "readonly string[]",
          required: true,
        },
        size: {
          description: "How large the keys are.",
          values: {
            sm: "For menus, rows and text. Key caps are 16px tall.",
            md: "For larger hints. Key caps are 20px tall.",
          },
          default: "sm",
        },
        variant: {
          description: "How the keys are drawn.",
          values: {
            filled: "One fill with 4px corners around all the keys.",
            keycap: "A separate cap for each key.",
            plain: "The keys as text, with no fill.",
          },
          default: "filled",
        },
        held: {
          description: "Draws the keys as pressed, for showing a shortcut while the user holds it.",
          default: false,
        },
        inverted: {
          description: "Recolours the keys to sit on a strong fill, such as a solid button.",
          default: false,
        },
        disabled: {
          description: "Dims the keys, for the shortcut of an action that can't run right now.",
          default: false,
        },
        xstyle: {
          description: "StyleX styles for the shortcut's place in a layout, such as margin.",
          type: 'Restyle<"Kbd">',
          webOnly: true,
        },
      },
    },
  },
};
