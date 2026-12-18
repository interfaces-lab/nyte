import type { ComponentDoc } from "./doc.ts";

export const doc: ComponentDoc<typeof import("./preview-card.tsx")> = {
  status: "public",
  title: "Preview card",
  summary:
    "A small card that shows more about a link or chip while the pointer rests on it or it has keyboard focus. Use it to preview what something points to, such as a cited chat or the text behind a pasted reference, without opening it.",
  guidance: {
    do: [
      "Keep the card to a few short lines. It is at most 260px wide.",
      "Put it on something that already works without the card, such as a link that opens the chat it previews.",
      "Pick a `side` that keeps the card off the content people are reading, such as `top` for a chip in the composer.",
      "Control it with `open` on `PreviewCard` and pass `anchor` when it should follow a highlighted row instead of the pointer, as the composer's suggestion list does.",
    ],
    dont: [
      "Don't put buttons or links in the card. It closes when the pointer leaves, and keyboard users can't move focus into it. Use `Popover`.",
      "Don't put anything there that people can't find another way. Touch screens have no hover, and screen readers don't announce the card.",
      "Don't use it for a one-line label on a button. Use `Tooltip`.",
    ],
  },
  accessibility: [
    "The card opens when the trigger gets keyboard focus, and after a short delay when the pointer rests on it.",
    "The card has no role and isn't announced. Whatever it says must also be reachable from the trigger or the page it links to.",
    "`PreviewCardTrigger` renders an `a` element. Give it an `href`, or render a different element through `render`.",
  ],
  components: {
    PreviewCard: {
      summary:
        "Holds the card's open state and renders nothing itself. Pass `open` to control it from outside.",
    },
    PreviewCardTrigger: {
      summary:
        "The link or chip that opens the card. Set `delay` in milliseconds to change how long the pointer must rest before the card opens.",
    },
    PreviewCardContent: {
      summary:
        "The card. It renders its own portal and positioner, so it takes the placement props directly, and it has Nyte's floating background, border and shadow.",
      props: {
        side: {
          description:
            "Which side of the trigger the card opens on. It flips when there isn't room.",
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
          description: "How the card lines up with the trigger along that side.",
          values: {
            start: "With the trigger's start edge.",
            center: "Centred on the trigger.",
            end: "With the trigger's end edge.",
          },
          default: "center",
        },
        sideOffset: {
          description: "The gap between the trigger and the card, in pixels. Nyte sets 4.",
          type: "number | OffsetFunction",
        },
        anchor: {
          description:
            "An element to place the card against instead of the trigger, such as the list a highlighted row belongs to.",
          type: "Element | RefObject<Element | null> | VirtualElement | (() => Element | VirtualElement | null) | null",
        },
        xstyle: {
          description:
            "StyleX styles for the card's width, height, padding, content layout and motion.",
          type: 'Restyle<"PreviewCardContent">',
          webOnly: true,
        },
      },
    },
  },
};
