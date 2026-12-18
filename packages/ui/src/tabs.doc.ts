import type { ComponentDoc } from "./doc.ts";

const anyXstyle = {
  description: "StyleX styles for the element.",
  type: "StyleXStyles",
  webOnly: true,
} as const;

export const doc: ComponentDoc<typeof import("./tabs.tsx")> = {
  status: "public",
  title: "Tabs",
  summary:
    "Switches between views that share one place on screen. Pick a look with `variant` on `Tabs.Root`, and every tab in it follows.",
  guidance: {
    do: [
      "Use `segmented` for two to four short options that change a view in place, such as light and dark mode.",
      "Use `underline` for the sections of a page or panel, and `plain` for compact headers and toolbars.",
      'Give `Tabs.List` an `aria-label` that names what the tabs switch, such as "Workspace".',
      "Keep labels to a word or two. Tabs don't wrap their text.",
      'Use `variant="bare"` on `Tabs.Tab` only for a tab strip with its own look, such as editor tabs, and style it fully through `xstyle`.',
    ],
    dont: [
      "Don't use tabs for steps people go through in order. Each tab should make sense on its own.",
      "Don't use a tab to run an action. Use a `Button`.",
      "Don't put more than four or five tabs in a `segmented` list. Every tab takes the width of the widest label.",
      "Don't add a `Tabs.Indicator` to a `segmented` or `underline` list. They already draw one.",
    ],
  },
  accessibility: [
    "Base UI gives the list the `tablist` role, each tab the `tab` role and each panel the `tabpanel` role, and links each tab to its panel.",
    "Arrow keys move between tabs. In a `segmented` list moving to a tab also selects it. In the other variants Enter or Space selects it.",
    "Each open panel is in the tab order, so keyboard users can move from the tabs into its content.",
    "Every tab keeps a hit area of at least 24px. In high contrast mode the active tab uses the system's selection colours.",
    "The list needs an `aria-label` or `aria-labelledby`.",
  ],
  components: {
    "Tabs.Root": {
      summary: "Holds the active tab and sets the look of every tab inside it.",
      props: {
        variant: {
          description: "How the tabs look.",
          values: {
            segmented:
              "Equal-width tabs in a tinted track, with a raised fill that slides to the active tab.",
            underline: "Text tabs over a hairline, with a line that slides under the active tab.",
            pill: "Rounded, outlined tabs, with the active one filled. For a row of categories or filters.",
            plain: "Text tabs with a soft fill behind the active one.",
          },
          default: "plain",
        },
        size: {
          description:
            "The size of the tabs. Defaults to `sm` for `segmented` and `md` for the other variants.",
          values: {
            sm: "Small text. 24px tall, except `underline` tabs, which get tighter padding.",
            md: "Base text. 28px tall.",
            lg: "Base text. 32px tall.",
          },
        },
        xstyle: anyXstyle,
      },
    },
    "Tabs.List": {
      summary:
        "Holds the tabs, and draws the sliding indicator for `segmented` and `underline` tabs.",
      props: {
        activateOnFocus: {
          description:
            "Selects a tab as soon as the arrow keys move to it. Defaults to `true` for `segmented` tabs and `false` for the rest.",
        },
        xstyle: {
          description: "StyleX styles for the list's placement, size, padding, layout and mask.",
          type: "StyleXStyles",
          webOnly: true,
        },
      },
    },
    "Tabs.Tab": {
      summary: "One tab. Its `value` names the panel it shows.",
      props: {
        variant: {
          description: "Drops the look set on `Tabs.Root`.",
          values: {
            bare: "Keeps only the 24px hit area and the focus ring, for a tab you style yourself.",
          },
        },
        xstyle: {
          description:
            "StyleX styles for the tab. Limited to margin, flex and grid placement unless `variant` is `bare`.",
          type: "StyleXStyles",
          webOnly: true,
        },
      },
    },
    "Tabs.Panel": {
      summary: "The content shown while the tab with the same `value` is active.",
      props: { xstyle: anyXstyle },
    },
    "Tabs.Indicator": {
      summary:
        "A box that follows the active tab's position and size, for a tab strip you style yourself. It has no fill of its own.",
      props: {
        xstyle: {
          description:
            "StyleX styles for its place in a layout, limited to margin, flex and grid placement.",
          type: "StyleXStyles",
          webOnly: true,
        },
      },
    },
  },
};
