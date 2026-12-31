import type { ComponentDoc } from "./doc.ts";

export const doc: ComponentDoc<typeof import("./alert-dialog.tsx")> = {
  status: "public",
  title: "Alert dialog",
  page: "dialog",
  summary:
    "`ConfirmDialog` asks the user to confirm a destructive action before it runs. It comes with a title, a description, a Cancel button and one red confirm button, so callers only supply the words and what happens on confirm.",
  guidance: {
    do: [
      "Use it before an action that deletes something or can't be undone, such as deleting a chat or discarding changes to a file.",
      "Close the dialog yourself in `onConfirm`, by setting `open` to false or calling `handle.close()`. Confirming doesn't close it.",
      "Set `pending` while the action runs and `error` if it fails, so the dialog stays open and says what went wrong.",
      "Open it through a handle from `createConfirmHandle` when the text depends on the item, such as the file being deleted. The text stays put while the dialog animates out.",
      "Pass `finalFocus` when the dialog opens from a menu item or a row that goes away, so focus lands somewhere sensible after it closes.",
      "Pass `onDontAskAgain` when the action is recoverable and people repeat it, such as moving a file to the Trash. Give the choice a switch in Settings, so it can be turned back on.",
    ],
    dont: [
      "Don't pass `onDontAskAgain` for an action that loses something for good.",
      "Don't use it for an action that can be undone. Run the action and offer Undo in a toast instead.",
      "Don't use it to collect input or show information. Build a `Dialog` for that.",
      'Don\'t write "Are you sure?" as the title. Name the action, such as "Delete Chat", and repeat it as `confirmLabel`.',
      "Don't leave out the consequence. Say in `description` what is lost, such as \"The chat and its history are deleted. This can't be undone.\"",
    ],
  },
  accessibility: [
    "Renders with the `alertdialog` role, labelled by its title and described by its description.",
    "Focus starts on Cancel, so pressing Enter by reflex doesn't confirm.",
    "Clicking outside doesn't close it. Escape and Cancel do, except while `pending` is set.",
    "While `pending` is set, the popup sets `aria-busy` and Cancel stays focusable, so keyboard focus isn't lost.",
    "`error` renders with the `alert` role, so screen readers read it as soon as it appears.",
    "Focus returns to the element that had it before the dialog opened. If that element is gone, pass `finalFocus`.",
  ],
  components: {
    ConfirmDialog: {
      summary:
        "A modal dialog that asks before a destructive action. Control it with `open` and `onClose`, or with `handle` and a function as `children`.",
      props: {
        open: {
          description:
            "Whether the dialog shows. Use it with `onClose`, `title`, `description`, `confirmLabel` and `onConfirm`. Leave it out when you pass `handle`.",
        },
        onClose: {
          description:
            "Called when the user cancels or presses Escape. Set `open` to false here. With a handle it is optional, because the handle closes the dialog itself.",
          type: "() => void",
        },
        title: {
          description: 'The heading, naming the action, such as "Delete Chat".',
          type: "string",
        },
        description: {
          description: "What the action does and what is lost, shown under the title.",
          type: "ReactNode",
        },
        confirmLabel: {
          description: "The label of the red confirm button. Usually the same words as the title.",
          type: "string",
        },
        onConfirm: {
          description:
            "Runs when the user presses the confirm button. It doesn't close the dialog, so close it here or once the action finishes.",
          type: "() => void",
        },
        rescue: {
          description:
            "A way to lose nothing, such as saving a file before it closes. It becomes the main button, after the confirm button.",
          type: "{ label: string; onClick: () => void }",
        },
        handle: {
          description:
            "A handle from `createConfirmHandle`. Call `handle.openWithPayload(item)` to open the dialog for one item, and `handle.close()` to close it.",
          type: "ConfirmHandle<Payload>",
        },
        children: {
          description:
            "With `handle`, a function that turns the payload into the dialog's `title`, `description`, `confirmLabel` and `onConfirm`, and optionally `rescue` and `onDontAskAgain`.",
          type: "(payload: Payload) => { title, description, confirmLabel, onConfirm, rescue?, onDontAskAgain? }",
        },
        pending: {
          description:
            "Marks the action as running. The confirm button shows a spinner, Cancel is disabled, and Escape no longer closes the dialog. `handle.close()` still does.",
          default: false,
        },
        error: {
          description: "A message shown in red above the buttons when the action failed.",
          type: "string",
        },
        onDontAskAgain: {
          description:
            'Shows a "Don\'t ask again" checkbox. Called just before `onConfirm`, or before `rescue.onClick`, when the box is checked. Save the choice here and skip the dialog next time. Cancelling discards it. With `handle`, `children` can return it instead, for a dialog that offers the box for some payloads only.',
          type: "() => void",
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
        finalFocus: {
          description:
            "Where focus goes after the dialog closes. Pass a ref when the element that opened it, such as a menu item, no longer exists.",
          type: "boolean | RefObject<HTMLElement | null> | ((closeType) => HTMLElement | boolean | null | void)",
        },
      },
    },
  },
};
