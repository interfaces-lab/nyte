import type { ComponentDoc } from "./doc.ts";

export const doc: ComponentDoc<typeof import("./scroll-area.tsx")> = {
  status: "public",
  title: "Scroll area",
  summary:
    "A box that scrolls its content when it doesn't fit, such as a sidebar's list or a document pane. Its scrollbar is thin and shows while the pointer is over the box.",
  guidance: {
    do: [
      "Give it a bounded size, such as `flex: 1` in a column or a `maxHeight`, so it has something to scroll within.",
      'Keep the default `gutter="end"` so the content doesn\'t shift when the scrollbar appears.',
      'Use `gutter="both"` for content centred in the box, such as a document column, so it stays centred.',
      'Pass a landmark in `render` when the scrolling box is one, such as `render={<nav aria-label="History" />}`.',
    ],
    dont: [
      "Don't nest one scroll area inside another along the same axis. People lose track of which one moves.",
      "Don't hide the scrollbar on content people need to reach with a mouse.",
    ],
  },
  accessibility: [
    "Scrolling stays native, so the wheel, the trackpad, the keyboard and screen readers all work as they do in any page.",
    "A scroll that reaches the end stops there instead of moving the page behind it. A scroll area inside another hands the scroll on to the outer one.",
  ],
  components: {
    ScrollArea: {
      summary:
        "The scrolling box. It takes a `div`'s props and scrolls both ways. Set `overflowX` or `overflowY` in `xstyle` to scroll one way only.",
      props: {
        gutter: {
          description: "Where to keep room for the scrollbar.",
          values: {
            end: "At the end edge, so the content doesn't move when the scrollbar shows. The default.",
            both: "At both edges, so centred content stays centred.",
            none: "Nowhere. The scrollbar takes room from the content when it shows.",
          },
          default: "end",
        },
        render: {
          description: "Another element to scroll, such as a `nav` or a `ul`.",
          type: "ReactElement | ((props, state) => ReactElement)",
        },
        xstyle: {
          description:
            "StyleX styles for the box's place in a layout, its size and its contents, such as `padding` and `overflowY`.",
          type: 'Restyle<"ScrollArea">',
          webOnly: true,
        },
      },
    },
  },
};
