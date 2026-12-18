import type { ComponentDoc } from "./doc.ts";

const xstyle = (type: string, description: string) =>
  ({ description, type, webOnly: true }) as const;

export const doc: ComponentDoc<typeof import("./dialog.tsx")> = {
  status: "public",
  title: "Dialog",
  summary:
    "A modal panel in the middle of the window, over a dimmed backdrop. Use it for a short task the user finishes or cancels before going back to what they were doing, such as naming a branch or trusting a folder.",
  guidance: {
    do: [
      "Give every dialog a `Dialog.Title`. It names the dialog for screen readers, so keep it even when the design has no visible heading and hide it with a visually hidden style.",
      "Put the buttons in `Dialog.Footer`, with Cancel first and the one `solid` action last.",
      'Wrap fields in a `form` inside `Dialog.Popup` and make the main action `type="submit"`, so Enter submits.',
      "While a save runs, ignore close requests in `onOpenChange`, set `aria-busy` on `Dialog.Popup`, and set `loading` on the main button.",
      "Use `Dialog.Close` with `render={<Button />}` for any button that only closes the dialog.",
    ],
    dont: [
      "Don't build a confirm step for a destructive action from these parts. Use `ConfirmDialog`, which focuses Cancel and can't be dismissed by a stray click.",
      "Don't open a dialog for a message that needs no answer. Use a toast, or show it inline.",
      "Don't wrap `Dialog.Popup` in a portal or add a backdrop. It renders both itself.",
      "Don't change the popup's background or border. Its `xstyle` takes size, position, padding, gap and alignment only, so every dialog looks the same.",
    ],
  },
  accessibility: [
    "The popup has the `dialog` role and is modal. Focus moves into it on open, stays inside it while open, and returns to the trigger on close.",
    "`Dialog.Title` labels the popup and `Dialog.Description` describes it.",
    "Escape and a click on the backdrop close it. Handle `onOpenChange` to refuse while work is in progress.",
    "Focus goes to the first focusable element by default. Pass `initialFocus` to `Dialog.Popup` when that isn't the right starting point, such as a text field further down.",
    "A dialog opened from a menu item has no trigger left to return to. Pass `finalFocus` to `Dialog.Popup` with a ref to a sensible place.",
  ],
  components: {
    "Dialog.Root": {
      summary:
        "Holds the dialog's open state and renders nothing itself. Pass `open` and `onOpenChange` to control it, or leave them out and use `Dialog.Trigger`.",
    },
    "Dialog.Trigger": {
      summary:
        "Opens the dialog when pressed. Render a `Button` through it with `render={<Button />}`.",
      props: {
        xstyle: xstyle("XStyle", "StyleX styles for the trigger."),
      },
    },
    "Dialog.Popup": {
      summary:
        "The dialog panel. It renders its own portal and backdrop, sits in the middle of the window, is up to 448px wide and scrolls when its content is taller than the window.",
      props: {
        tint: {
          description: "Tints the dialog's background, borders and text with a hue.",
          values: {
            gray: "Gray.",
            brown: "Brown.",
            orange: "Orange.",
            yellow: "Yellow.",
            green: "Green.",
            blue: "Blue.",
            purple: "Purple.",
            pink: "Pink.",
            red: "Red.",
            teal: "Teal.",
          },
        },
        xstyle: xstyle(
          'Restyle<"Dialog.Popup">',
          "StyleX styles for the panel's size, position, padding, gap and alignment, such as a wider `width` for a form.",
        ),
      },
    },
    "Dialog.Header": {
      summary: "Stacks the title and description with a small gap between them.",
      props: {
        xstyle: xstyle(
          'Restyle<"Dialog.Header">',
          "StyleX styles for the header's margin and place in the layout.",
        ),
      },
    },
    "Dialog.Title": {
      summary:
        "The dialog's heading, in large medium-weight text. It also labels the dialog for screen readers.",
      props: {
        xstyle: xstyle(
          'Restyle<"Dialog.Title">',
          "StyleX styles for the title's layout, width, text and colour.",
        ),
      },
    },
    "Dialog.Description": {
      summary:
        "A sentence or two under the title, in secondary text. It also describes the dialog for screen readers.",
      props: {
        xstyle: xstyle(
          'Restyle<"Dialog.Description">',
          "StyleX styles for the description's layout, width, text and colour.",
        ),
      },
    },
    "Dialog.Footer": {
      summary:
        "Lays out the dialog's buttons side by side in equal widths. When the dialog is 320px wide or less, they stack instead.",
      props: {
        xstyle: xstyle(
          'Restyle<"Dialog.Footer">',
          "StyleX styles for the footer's margin and place in the layout.",
        ),
      },
    },
    "Dialog.Close": {
      summary:
        "Closes the dialog when pressed. Render a `Button` through it with `render={<Button />}`.",
      props: {
        xstyle: xstyle("XStyle", "StyleX styles for the close button."),
      },
    },
  },
};
