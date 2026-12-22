import type { ComponentDoc } from "./doc.ts";

export const doc: ComponentDoc<typeof import("./toast.tsx")> = {
  status: "public",
  title: "Toast",
  summary:
    "A short notice that appears in a stack. It goes away on its own, unless it is a warning or an error. Use it for the outcome of work the user didn't just watch finish, such as a background save that failed. Show one with `toast.add`.",
  guidance: {
    do: [
      "Render one `ToastProvider` around the app and one `ToastStack` inside it. Then call `toast.add({ type, title })` from anywhere.",
      "Set `type` so the icon matches the outcome: `success`, `error`, `warning`, `info` or `loading`.",
      'Write the title as the outcome, and the next step if there is one, such as "Couldn\'t save model preferences. Try again."',
      'Offer a way back with `actionProps`, such as `{ children: "Undo", onClick }`, after an action that changed several things at once.',
      "For work that takes a while, use `toast.promise`, or add a `loading` toast with `timeout: 0` and close it with `toast.close(id)` when the work ends.",
    ],
    dont: [
      "Don't toast a change the user can already see, such as a switch they just flipped.",
      'Don\'t give each call a fresh `id`. Without an `id`, adding the same toast while it still shows counts it up, such as "×3", instead of stacking copies.',
      "Don't rely on a `success` or `info` toast for anything the user must act on. Those leave by themselves. Only `warning` and `error` toasts stay until they are dismissed.",
      "Don't render a second `ToastStack` to show toasts in two places. Only the first one mounted shows toasts.",
    ],
  },
  accessibility: [
    'The stack is a region named "Notifications" and a polite live region, so screen readers read new toasts without moving focus.',
    "F6 moves focus to the stack. Tab then moves through the toasts and their buttons.",
    "Timers pause while the pointer is over the stack or focus is in it.",
    'Each toast has a Dismiss button labelled "Dismiss notification". Error toasts with a text title also get a Copy error button.',
    'Set `priority: "high"` in `toast.add` for a toast screen readers should announce right away, as an alert.',
    "With reduced motion, toasts appear and leave without moving.",
  ],
  components: {
    ToastProvider: {
      summary:
        "Connects `toast` to the toasts on screen. Wrap the app in one. It shows at most three toasts at a time.",
    },
    ToastStack: {
      summary:
        "Where the toasts show: stacked up from the bottom end corner of the window. Older toasts tuck behind the newest one and fan out while the pointer is over them. Swiping a toast down or right dismisses it.",
      props: {
        above: {
          description:
            "The CSS anchor name of an element at the bottom of the window that the toasts stay clear of, such as a composer. Give that element the same `anchorName`.",
          type: "string",
        },
      },
    },
  },
};
