import type { ComponentDoc } from "./doc.ts";

const anyXstyle = {
  description: "StyleX styles for the element.",
  type: "StyleXStyles",
  webOnly: true,
} as const;

export const doc: ComponentDoc<typeof import("./collapsible.tsx")> = {
  status: "public",
  title: "Collapsible",
  summary:
    "A section that opens and closes from a trigger. Use it to tuck away detail people only sometimes need, such as tool output or advanced settings.",
  guidance: {
    do: [
      "Put a `Collapsible.Chevron` inside the trigger, before the label, so it turns as the section opens.",
      'Write the trigger label so people know what\'s inside before they open it, such as "Tool permissions".',
      "Set `animated={false}` on a panel with long or constantly updating content, where animating its height would stutter.",
      'Use `variant="plain"` when the trigger is a custom row, and give it a focus ring through `xstyle`.',
    ],
    dont: [
      "Don't hide something people need to finish the task in front of them, such as an error they have to fix.",
      "Don't use it to switch between views of the same thing. Use `Tabs`.",
      "Don't use `Collapsible.Preview` without a `Collapsible.Trigger`. The preview can't be reached from the keyboard.",
      "Don't put interactive controls in a trigger and expect them to toggle it. Clicks on buttons, links and fields inside the trigger go to those controls only.",
    ],
  },
  accessibility: [
    "The trigger is a native button. Base UI sets `aria-expanded` and `aria-controls` on it, and Enter and Space toggle it.",
    "The `disclosure` trigger has a focus ring. A `plain` trigger has none until you add one.",
    "A closed panel stays in the page but hidden, so the browser's find in page can match text in it and open the section.",
    "The chevron is hidden from screen readers. The trigger's label carries the meaning.",
    "Opening and closing don't animate when the user asks for reduced motion.",
  ],
  components: {
    "Collapsible.Root": {
      summary:
        "Holds the open state. Use `defaultOpen` to start open, or `open` and `onOpenChange` to control it.",
      props: { xstyle: anyXstyle },
    },
    "Collapsible.Trigger": {
      summary:
        "The button that opens and closes the section. It ignores clicks on controls inside it, and clicks that select text in it.",
      props: {
        variant: {
          description: "How the trigger looks.",
          values: {
            disclosure:
              "A full-width row in secondary text that brightens on hover, with a focus ring. For a labelled section in a panel or settings page.",
            plain: "No styling beyond resetting the button. For a trigger you lay out yourself.",
          },
          default: "disclosure",
        },
        xstyle: anyXstyle,
      },
    },
    "Collapsible.Panel": {
      summary: "The content that shows when the section is open.",
      props: {
        animated: {
          description: "Animates the panel's height and opacity as it opens and closes.",
          default: true,
        },
        hiddenUntilFound: {
          description:
            "Keeps a closed panel in the page so the browser's find in page can reach its text and open it.",
          default: true,
        },
        xstyle: anyXstyle,
      },
    },
    "Collapsible.Chevron": {
      summary:
        "A chevron that turns a quarter turn when the section opens. Place it inside `Collapsible.Trigger`, which tells it the state.",
      props: {
        size: {
          description: "The size of the chevron.",
          values: {
            "2xs": "10px, for a trigger in small text.",
            xs: "12px.",
            sm: "14px.",
            md: "16px.",
            lg: "20px.",
          },
          default: "2xs",
        },
        xstyle: {
          description: "StyleX styles for its placement, size, colour, display and motion.",
          type: "StyleXStyles",
          webOnly: true,
        },
      },
    },
    "Collapsible.Preview": {
      summary:
        "Use it in place of `Collapsible.Panel` to show part of the content while the section is closed. Clicking the preview opens the section, and does nothing once it's open. You decide when to render it and how much of it shows.",
      props: { xstyle: anyXstyle },
    },
  },
};
