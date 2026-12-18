import type { ComponentDoc } from "./doc.ts";

export const doc: ComponentDoc<typeof import("./toast.tsx")> = {
  status: "public",
  title: "Toast",
  summary:
    "A short notice that appears in a stack and goes away on its own. Use it for the outcome of work the user didn't just watch finish, such as a background save that failed. Show one with `toast.add`.",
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
      "Don't rely on a `success` or `info` toast for anything the user must act on. Those are gone once they leave the stack. Only `warning` and `error` toasts are kept, for `useHeldToasts`.",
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
        "Where the toasts show. By default they hang below `anchor`, or at the top end corner of the window when there is no anchor. Older toasts tuck behind the newest one and fan out while the pointer is over them.",
      props: {
        anchor: {
          description:
            "The CSS anchor name of the element the toasts hang below, such as `--nyte-needs-you`. Give that element the same `anchorName`.",
          type: "string",
        },
        placement: {
          description: "Where the stack sits.",
          values: {
            anchor: "Below `anchor`. Swiping a toast up or right dismisses it.",
            corner:
              "In the window's bottom end corner, for when the anchor is out of sight. Swiping a toast down or right dismisses it.",
          },
          default: "anchor",
        },
        hidden: {
          description:
            "Hides the stack while keeping its toasts, such as while a panel lists the same notices.",
          default: false,
        },
      },
    },
    ToastGlyph: {
      summary:
        "The icon a toast shows for its `type`. Use it to list toasts outside the stack, such as held ones in a notifications panel.",
      props: {
        type: {
          description:
            "The toast's type. `success`, `error`, `warning` and `info` show a coloured status icon, `loading` shows a spinner, and anything else shows a gray info icon.",
          type: "string | undefined",
          required: true,
        },
      },
    },
  },
};
