import type { ComponentDoc } from "./doc.ts";

export const doc: ComponentDoc<typeof import("./tooltip.tsx")> = {
  status: "public",
  title: "Tooltip",
  summary:
    "A short label that appears beside a control on hover or keyboard focus. Use it to name an icon-only button and to show its keyboard shortcut.",
  guidance: {
    do: [
      "Wrap the app in one `TooltipProvider`. Inside it, moving from one trigger to the next opens the next tooltip at once instead of waiting again.",
      'Use the same words as the trigger\'s `aria-label`, such as "Copy output".',
      'Pass a keyboard shortcut as `shortcut`, one key per item, such as `["⌘", "C"]`. It renders as keycaps after the label.',
      "Keep it to a few words. The tooltip wraps at 260px.",
    ],
    dont: [
      "Don't put links or buttons in a tooltip. Keyboard users can't move focus into it. Use `Popover`.",
      "Don't use it for anything people need to finish a task. Touch screens have no hover, so put that text on the page.",
      "Don't use a tooltip to explain a disabled button. Set `disabledReason` on the `Button`.",
      "Don't repeat a label that is already visible on the trigger.",
    ],
  },
  accessibility: [
    "The tooltip opens on hover and on keyboard focus, and Escape closes it.",
    "The tooltip isn't linked to its trigger, so screen readers don't read it. The trigger needs its own accessible name, such as an `aria-label` with the same words.",
    "`TooltipTrigger` removes the trigger's `title`, so the browser's own tooltip doesn't show on top of this one.",
    "With reduced motion, the tooltip appears without a transition.",
  ],
  components: {
    TooltipProvider: {
      summary:
        "Sets the timing for every tooltip inside it. Put one near the root of the app. Without it, each tooltip waits Base UI's default of 600ms before opening.",
      props: {
        delay: {
          description:
            "How long the pointer rests on a trigger before its tooltip opens, in milliseconds.",
          type: "number",
          default: 300,
        },
        closeDelay: {
          description: "How long a tooltip stays open after the pointer leaves, in milliseconds.",
          type: "number",
          default: 100,
        },
        timeout: {
          description:
            "For how long after one tooltip closes the next one opens without `delay`, in milliseconds.",
          type: "number",
          default: 200,
        },
      },
    },
    Tooltip: {
      summary:
        "Holds one tooltip's open state and renders nothing itself. Put a `TooltipTrigger` and a `TooltipContent` inside.",
    },
    TooltipTrigger: {
      summary:
        "The control the tooltip belongs to. Render a `Button` through it with `render={<Button />}`.",
    },
    TooltipContent: {
      summary:
        "The tooltip itself. It renders its own portal and positioner, so it takes the placement props directly.",
      props: {
        side: {
          description:
            "Which side of the trigger the tooltip opens on. It flips when there isn't room.",
          values: {
            top: "Above the trigger.",
            bottom: "Below the trigger.",
            left: "To the left of the trigger.",
            right: "To the right of the trigger.",
            "inline-start": "Before the trigger in reading order, left in left-to-right text.",
            "inline-end": "After the trigger in reading order, right in left-to-right text.",
          },
          default: "bottom",
        },
        align: {
          description: "How the tooltip lines up with the trigger along that side.",
          values: {
            start: "With the trigger's start edge.",
            center: "Centred on the trigger.",
            end: "With the trigger's end edge.",
          },
          default: "center",
        },
        sideOffset: {
          description: "The gap between the trigger and the tooltip, in pixels. Nyte sets 6.",
          type: "number | OffsetFunction",
        },
        shortcut: {
          description:
            "The keys of the trigger's keyboard shortcut, one per item. They show as keycaps after the label.",
          type: "readonly string[]",
        },
        xstyle: {
          description:
            "StyleX styles for the tooltip's width, height, padding, content layout and motion.",
          type: 'Restyle<"TooltipContent">',
          webOnly: true,
        },
      },
    },
  },
};
