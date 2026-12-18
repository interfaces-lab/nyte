# Empty state

Import from `@nyte-ai/ui/empty-state`.

What a pane shows when nothing is open in it, such as an editor with no file. It centres a column of places to start: a search box, a few common actions and a list of recent items.

## Usage

- Lead with the action people take most, such as a search box to open a file, and give it focus.
- Group the rest in `EmptyState.Section`s with short titles, such as "Start" and "Recent", and put a `Row` in each for every item.
- Put it in a scrolling container that fills the pane, so a long list of recent items scrolls.
- Don't add an illustration or a large icon. The actions are the content.
- Don't explain what the pane is for. The actions show it.
- Don't use it for a list with no results. Say what's missing in a line of text where the list would be.

## Accessibility

- Each `EmptyState.Section` is a `section` named by its title, an `h2`, so screen reader users can jump between them.

## `EmptyState`

The centred column, at most 880px wide, with space above it that grows with the window's height. It takes a `div`'s props.

- `xstyle` (`Restyle<"EmptyState">`, web only): StyleX styles for the column's place in a layout and its size, such as `maxWidth`.

## `EmptyState.Section`

A titled list inside the column. Its children follow a small heading. It takes a `section`'s props.

- `title` (`ReactNode`, required): The section's heading, a word or two in sentence case.
