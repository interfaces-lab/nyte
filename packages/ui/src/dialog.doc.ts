import type { Dialog } from "./dialog.tsx";
import type { ComponentDoc } from "./doc.ts";

const xstyle = (type: string, description: string) =>
  ({ description, type, webOnly: true }) as const;

/** Describes the dialog API for the design site and NDS skill. */
export const doc: ComponentDoc<{ Dialog: typeof Dialog }> = {
  status: "public",
  title: "Dialog",
  summary:
    "A centered dialog, swipeable sheet, side drawer or full-screen page. Choose a placement on the root. Touch and trackpad gestures use native scroll snapping. A spring moves the panel when it opens, changes height or closes.",
  guidance: {
    do: [
      "Give every dialog a `Dialog.Title`. It names the dialog for screen readers, so keep it even when the design has no visible heading and hide it with a visually hidden style.",
      'Set `placement="bottom"` and `snapPoints={[0.5, 1]}` for a sheet that opens halfway and expands to full height.',
      "Keep the title, handle and close button outside `Dialog.Scroll` so they stay visible. Always offer a way to close without swiping.",
      "Put the buttons in `Dialog.Footer`, with Cancel first and the one `solid` action last.",
      'Wrap fields in a `form` inside `Dialog.Popup` and make the main action `type="submit"`, so Enter submits.',
      "While a save runs, ignore close requests in `onOpenChange`, set `aria-busy` on `Dialog.Popup`, and set `loading` on the main button.",
      "Use `Dialog.Close` with `render={<Button />}` for any button that only closes the dialog.",
    ],
    dont: [
      "Don't build a confirm step for a destructive action from these parts. Use `ConfirmDialog`, which focuses Cancel and can't be dismissed by a stray click.",
      "Don't open a dialog for a message that needs no answer. Use a toast, or show it inline.",
      "Don't wrap `Dialog.Popup` in a portal or add a backdrop. It renders both itself.",
      "Don't change the popup's background or border. Use size and gap overrides on swipeable panels so the gesture controls their movement.",
    ],
  },
  accessibility: [
    "The popup has the `dialog` role and is modal by default. Focus moves into it on open, stays inside it while open, and returns to the trigger on close.",
    "`Dialog.Title` labels the popup and `Dialog.Description` describes it.",
    "Escape and a click on the backdrop close it. Handle `onOpenChange` to refuse while work is in progress.",
    "Centered forms focus the first focusable element on keyboard or mouse open. Swipeable panels focus the popup. Pass `initialFocus` to `Dialog.Popup` when that isn't the right starting point, such as a text field further down.",
    "With several snap points, the handle is a slider. Use arrow keys to change height, or Home and End for the smallest and largest heights.",
    "Reduced motion skips the spring.",
    "A dialog opened from a menu item has no trigger left to return to. Pass `finalFocus` to `Dialog.Popup` with a ref to a sensible place.",
  ],
  components: {
    "Dialog.Root": {
      summary:
        "Holds the dialog's open state and renders nothing itself. Pass `open` and `onOpenChange` to control it, or leave them out and use `Dialog.Trigger`.",
      props: {
        placement: {
          description:
            "Where the panel rests. Edge panels slide in and swipe back toward the same edge.",
          default: "center",
          values: {
            bottom: "Bottom edge. Swipe down.",
            top: "Top edge. Swipe up.",
            left: "Left sidebar. Swipe left.",
            right: "Right sidebar. Swipe right.",
            center: "Centered dialog. Set swipeDirection to up for a swipeable card.",
          },
        },
        swipeDirection: {
          description: "Give a centered dialog an upward swipe to dismiss it.",
          values: { up: "Slide from the top and swipe up to dismiss." },
        },
        modal: {
          description:
            "By default the sheet traps focus and blocks page interaction. Set false to leave the page interactive.",
          type: 'boolean | "trap-focus"',
          default: true,
        },
        disablePointerDismissal: {
          description: "Keep the panel open on an outside press.",
          default: false,
        },
        snapPoints: {
          description:
            "Heights for bottom placement, smallest first. Use fractions of the viewport up to 1, numbers above 1 for pixels, or lengths in px or rem.",
          type: "(number | string)[]",
        },
        defaultSnapPoint: {
          description: "Initial height. Defaults to the first snap point.",
          type: "number | string",
        },
        snapPoint: {
          description: "The controlled height, one of the snap points.",
          type: "number | string",
        },
        onSnapPointChange: {
          description:
            "Receives the height when a gesture settles, the handle changes the height or the sheet resets on close.",
          type: "(point: number | string) => void",
        },
        snapToSequentialPoints: {
          description: "Limit how far a quick flick can skip through the heights.",
          default: false,
        },
      },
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
        "Renders the panel and its portal. Centered dialogs are up to 448px wide. Edge placements add a viewport that accounts for the on-screen keyboard. Pass `initialFocus` or `finalFocus` to direct focus.",
      props: {
        variant: {
          description: "How the panel fits the window.",
          values: {
            detached: "Leaves space between the panel and the edges of the window.",
            page: "Fills the window and slides in from the chosen edge.",
          },
        },
        tint: {
          description: "Tints the dialog's background, borders and text with a hue.",
          values: {
            gray: "Grey.",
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
    "Dialog.Handle": {
      summary:
        "Drag to resize or dismiss. Press to step to the next height or close from the last one.",
    },
    "Dialog.Scroll": {
      summary:
        "The scrollable body. Expand a bottom sheet before scrolling the list. Keyboard focus inside the body expands the sheet.",
      props: {
        xstyle: xstyle(
          'Restyle<"Dialog.Scroll">',
          "StyleX styles for the body layout and contents.",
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
