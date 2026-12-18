# Virtual list

Import from `@nyte-ai/ui/virtual-list`.

A scrolling list that draws only the rows in view, for lists that can run to thousands of rows, such as the changed files in a repository. It scrolls like a `ScrollArea` and keeps the page fast however long the list grows.

## Usage

- Use it for a list that can grow past a few hundred rows. A shorter list is simpler as a `ScrollArea` with every row in it.
- Make every row the same height, such as one `Row` each. The list measures the first row it draws and places the rest from that.
- Return a stable key from `getItemKey`, such as a file's path, so a row keeps its state while the list changes.
- Name the list with `aria-label`, such as "Changes".
- Don't give rows different heights, such as a row that wraps or expands. They would overlap.
- Don't put a gap or margin between rows. Space the content inside each row instead.
- Don't count on finding rows out of view in the page, such as with the browser's find. Only the rows in view, and a few either side, exist.

## Accessibility

- The list has `role="list"` and each row `role="listitem"` with `aria-setsize` and `aria-posinset`, so screen readers announce a row's place in the whole list, not just in the rows drawn.
- The row that has keyboard focus stays drawn while it's scrolled out of view, so focus isn't lost.
- Tab moves through the controls in the rows drawn, and the list scrolls to keep the focused one in view.

## `VirtualList`

The list. It takes a `ScrollArea`'s props, and its size comes from them, such as `flex: 1` or a `height` in `xstyle`.

- `items` (`readonly Item[]`, required): The items to list, in order.
- `getItemKey` (`(item: Item, index: number) => Key`, required): A key for an item that stays the same while the list changes.
- `renderItem` (`(item: Item, index: number) => ReactNode`, required): Draws one row. Every row must have the same height.
- `xstyle` (`Restyle<"ScrollArea">`, web only): StyleX styles for the list's place in a layout, its size and its padding, such as `flex: 1`.
