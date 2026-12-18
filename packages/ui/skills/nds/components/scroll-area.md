# Scroll area

Import from `@nyte-ai/ui/scroll-area`.

A box that scrolls its content when it doesn't fit, such as a sidebar's list or a document pane. Its scrollbar is thin and shows while the pointer is over the box.

## Usage

- Give it a bounded size, such as `flex: 1` in a column or a `maxHeight`, so it has something to scroll within.
- Keep the default `gutter="end"` so the content doesn't shift when the scrollbar appears.
- Use `gutter="both"` for content centred in the box, such as a document column, so it stays centred.
- Pass a landmark in `render` when the scrolling box is one, such as `render={<nav aria-label="History" />}`.
- Don't nest one scroll area inside another along the same axis. People lose track of which one moves.
- Don't hide the scrollbar on content people need to reach with a mouse.

## Accessibility

- Scrolling stays native, so the wheel, the trackpad, the keyboard and screen readers all work as they do in any page.
- A scroll that reaches the end stops there instead of moving the page behind it. A scroll area inside another hands the scroll on to the outer one.

## `ScrollArea`

The scrolling box. It takes a `div`'s props and scrolls both ways. Set `overflowX` or `overflowY` in `xstyle` to scroll one way only.

- `gutter` (`"end" | "both" | "none"`, default `"end"`): Where to keep room for the scrollbar.
  - `"end"`: At the end edge, so the content doesn't move when the scrollbar shows. The default.
  - `"both"`: At both edges, so centred content stays centred.
  - `"none"`: Nowhere. The scrollbar takes room from the content when it shows.
- `render` (`ReactElement | ((props, state) => ReactElement)`): Another element to scroll, such as a `nav` or a `ul`.
- `xstyle` (`Restyle<"ScrollArea">`, web only): StyleX styles for the box's place in a layout, its size and its contents, such as `padding` and `overflowY`.
