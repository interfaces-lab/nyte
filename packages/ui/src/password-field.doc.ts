import type { ComponentDoc } from "./doc.ts";

export const doc: ComponentDoc<typeof import("./password-field.tsx")> = {
  status: "public",
  title: "Password field",
  summary:
    "A field for a password, API key or other secret, masked until people press the eye button at its end. It looks like an `InputGroup` holding an `Input`. It's built on Base UI's Password Field, which Base UI marks as a preview, so its behaviour may change in a later Base UI release.",
  guidance: {
    do: [
      "Use it for anything people shouldn't have to show on screen to type, such as a password, an API key or a token.",
      'Name what it holds in `toggleLabel` when it isn\'t a password, such as "Show API key", so the button says what it shows.',
      'Use `variant="code"` for keys and tokens, as `Input` does.',
      'Leave `autoComplete` at its default, `current-password`, for signing in. Set `autoComplete="new-password"` on a field that sets a new password, so password managers offer to make one. Set `autoComplete="off"` for a secret that isn\'t a sign-in, such as an API key.',
      "Put it in the `form` it belongs to. Submitting the form masks the value again, and resetting it restores the starting visibility.",
    ],
    dont: [
      "Don't build the reveal button yourself from an `InputGroup`, an `Input` and a `Toggle`. `PasswordField` keeps the input's type, the button's pressed state and its name in step.",
      "Don't change `toggleLabel` as the value is shown and hidden. The button announces that it's pressed, and a label that flips as well reads twice.",
      "Don't wrap it in a `label` element. The label would hold the button too, and its name would join the field's. Link a `label` with `htmlFor` and `id`, or use `aria-label`.",
      "Don't use it for a value people need to check as they type, such as a username or a one-time code they read off another screen. Use an `Input`.",
    ],
  },
  accessibility: [
    "The value is a native `input` that switches between `password` and `text`. It sets `autocomplete` off while the value shows, so browsers don't keep it in their autofill history.",
    "The eye button is a toggle with `aria-pressed` and `aria-controls` pointing at the field. Its name stays the same and the pressed state carries whether the value shows.",
    "The eye is struck through while the value is hidden and plain while it shows. The swap has no animation.",
    "Clicking the button while typing leaves focus and the caret in the field, so people can keep typing. From the keyboard, Tab reaches the button after the field.",
    "The field has no name of its own. Give it an `aria-label`, or a `label` linked with `htmlFor` and `id`.",
    '`disabled` or `state="disabled"` disables the field and the button together.',
  ],
  components: {
    PasswordField: {
      summary:
        "The field and its eye button in one frame. Props for the `input`, such as `value`, `placeholder` and `aria-label`, go to the input. `xstyle`, `className` and `style` go to the frame.",
      props: {
        variant: {
          description: "How the frame is drawn, as for `InputGroup`.",
          values: {
            raised:
              "An elevated fill, a hairline border and a small shadow. For fields in forms and dialogs.",
            lifted: "A fainter border and a deeper shadow. For a field on a tinted card or tray.",
            quiet: "A translucent muted fill with no shadow. For a field in a sidebar.",
            code: "Monospace text on the base background. For keys and tokens. The placeholder stays in the sans font.",
            ghost:
              "No fill, border or focus ring, but the same height and padding. For a field inside a frame drawn by something else.",
          },
          default: "raised",
        },
        size: {
          description:
            "The height of the field, as for `Input`. The eye button is one size smaller, so it sits inside the frame.",
          values: {
            sm: "24px, for dense panels.",
            md: "28px, the default.",
            lg: "32px, for forms and dialogs.",
            xl: "36px, for a single prominent field.",
          },
          default: "md",
        },
        state: {
          description:
            "The field's state. You can also set `disabled` or `aria-invalid` directly, which gives the same look.",
          values: {
            default: "Editable, with no error.",
            invalid: "Red text, fill and border, and sets `aria-invalid`.",
            disabled: "Dimmed, and disables the field and its button.",
          },
        },
        focusRing: {
          description:
            "Shows a focus ring when the field gets keyboard focus. Turn it off only where focus is plain without it.",
          default: true,
        },
        disabled: {
          description: "Disables the field and its eye button.",
          default: false,
        },
        revealed: {
          description:
            "Whether the value shows as plain text, for a field whose visibility you control. Pair it with `onRevealedChange`.",
        },
        defaultRevealed: {
          description:
            "Whether the value starts out showing, for a field that keeps its own state.",
          default: false,
        },
        onRevealedChange: {
          description:
            "Called when the value is about to show or hide: from the button, from submitting the form (`form-submit`) or from resetting it (`form-reset`). Call `eventDetails.cancel()` to stop the change.",
          type: "(revealed: boolean, eventDetails: PasswordFieldPreview.Root.ChangeEventDetails) => void",
        },
        toggleLabel: {
          description:
            'The eye button\'s accessible name and tooltip. Name what the field holds, such as "Show API key".',
          type: "string",
          default: "Show password",
        },
        xstyle: {
          description: "StyleX styles for the frame's margin, flex placement and width.",
          type: 'Restyle<"PasswordField">',
          webOnly: true,
        },
      },
    },
  },
};
