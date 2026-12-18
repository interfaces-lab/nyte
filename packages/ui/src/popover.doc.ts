import type { ComponentDoc } from "./doc.ts";

const xstyle = (type: string, description: string) =>
  ({ description, type, webOnly: true }) as const;

export const doc: ComponentDoc<typeof import("./popover.tsx")> = {
  status: "public",
  title: "Popover",
  summary:
    "A small floating panel that opens from a trigger and stays next to it. Use it for a picker, a short form or a list tied to one control, such as a branch switcher or the notifications under a bell.",
  guidance: {
    do: [
      "Build it from `Popover.Root`, `Popover.Trigger`, `Popover.Portal`, `Popover.Positioner` and `Popover.Popup`. Unlike `Dialog.Popup` and `TooltipContent`, the popup doesn't render its own portal or positioner.",
      "Name the panel with `Popover.Title`, or with `aria-label` on `Popover.Popup` when it has no visible heading.",
      "Set `matchAnchorWidth` when the panel lists choices for a wide trigger, so the two line up.",
      "Control it with `open` and `onOpenChange` when picking a value should close it, and close it in the same handler that saves the value.",
    ],
    dont: [
      "Don't use a popover for a list of commands. Use `Menu`, which gives each item a menu role and arrow key movement.",
      "Don't use it for a hint on hover. Use `Tooltip` for a label or `PreviewCard` for a summary. A popover opens on press.",
      "Don't put a task in it that must be finished before anything else, such as a destructive confirm. Use `Dialog` or `ConfirmDialog`.",
      "Don't give the popup a background, border or shadow. `Popover.Popup` already has them, and its `xstyle` takes only size, padding, content layout and motion.",
    ],
  },
  accessibility: [
    'The trigger sets `aria-haspopup="dialog"` and `aria-expanded`. The popup has the `dialog` role, labelled by `Popover.Title` and described by `Popover.Description`.',
    "Escape and a click outside close it, and focus returns to the trigger.",
    'It isn\'t modal by default, so Tab can leave the panel. Set `modal="trap-focus"` on `Popover.Root` to keep focus inside, and render a `Popover.Close` in the panel so touch screen reader users can still get out.',
    "A popup without `Popover.Title` needs an `aria-label`, or screen readers announce an unnamed dialog.",
  ],
  components: {
    "Popover.Root": {
      summary:
        "Holds the popover's open state and renders nothing itself. Pass `open` and `onOpenChange` to control it.",
    },
    "Popover.Trigger": {
      summary:
        "Opens and closes the popover when pressed. Render a `Button` through it with `render={<Button />}`.",
    },
    "Popover.Portal": {
      summary: "Moves the positioner and popup to the end of the document, above other content.",
    },
    "Popover.Backdrop": {
      summary:
        "A layer behind the popup, unstyled. Most popovers don't need one. Add it only when the page behind should look inactive.",
      props: {
        xstyle: xstyle("XStyle", "StyleX styles for the backdrop."),
      },
    },
    "Popover.Positioner": {
      summary:
        "Places the popup beside the trigger and moves it to stay inside the window. Set `side`, `align` and `sideOffset` here.",
      props: {
        positionMethod: {
          description: "How the popup is positioned.",
          values: {
            fixed: "Against the window, so a scrolling or clipped parent can't cut it off.",
            absolute: "Against the nearest positioned ancestor.",
          },
          default: "fixed",
        },
        collisionPadding: {
          description:
            "How close the popup may come to the window edge before it shifts or flips. Nyte sets 8px.",
          type: "number | { top?, right?, bottom?, left? }",
        },
        xstyle: xstyle(
          'Restyle<"Popover.Positioner">',
          "StyleX styles for the positioner's position and stacking, such as `zIndex`.",
        ),
      },
    },
    "Popover.Popup": {
      summary:
        "The panel. It has Nyte's floating background, border and shadow, rounds its corners, and scrolls when it is taller than the space available.",
      props: {
        matchAnchorWidth: {
          description: "Makes the panel exactly as wide as the trigger.",
          default: false,
        },
        xstyle: xstyle(
          'Restyle<"Popover.Popup">',
          "StyleX styles for the panel's width, height, padding, content layout and motion.",
        ),
      },
    },
    "Popover.Arrow": {
      summary:
        "An element that points from the popup to the trigger. It has no Nyte styles, so draw it yourself.",
    },
    "Popover.Viewport": {
      summary:
        "Wraps the popup's content so it can animate when one popover moves between several triggers that share a handle.",
    },
    "Popover.Title": {
      summary:
        "A heading inside the panel, in medium-weight text. It also labels the popup for screen readers.",
      props: {
        xstyle: xstyle(
          'Restyle<"Popover.Title">',
          "StyleX styles for the title's layout, width, text and colour.",
        ),
      },
    },
    "Popover.Description": {
      summary:
        "A line of secondary text inside the panel. It also describes the popup for screen readers.",
      props: {
        xstyle: xstyle(
          'Restyle<"Popover.Description">',
          "StyleX styles for the description's layout, width, text and colour.",
        ),
      },
    },
    "Popover.Close": {
      summary:
        "Closes the popover when pressed. Render a `Button` through it with `render={<Button />}`.",
    },
  },
};
