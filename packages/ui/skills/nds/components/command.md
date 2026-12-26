# Command

Import from `@nyte-ai/ui/command`.

A search palette that opens over the app behind a dimmed backdrop. Use it to find and run commands, files or other things from anywhere, usually from a keyboard shortcut.

## Usage

- Filter the results yourself and pass the matching ones as `items` to `Command.Popup`. The palette shows what you give it and doesn't filter on its own.
- Control the search text with `value` and `onValueChange` on `Command.Popup`, and clear it when the palette closes.
- Run the command from each item's `onClick`. Pressing Enter on the highlighted item fires it too.
- Show the command's keyboard shortcut with `shortcut`, and a file or command icon with `leading`.
- Set `title` to what the palette searches, such as "Go to file", so screen readers announce it.
- Don't use it for a choice tied to one control. Use `Autocomplete` or `Select` beside the field.
- Don't leave the list blank when nothing matches. Put a short message in `Command.Empty`.
- Don't put a `Command.Group` with no items in the list. Its heading would show with nothing under it.
- Don't put your own content in `Command.Footer`. It always shows the same key hints.

## Accessibility

- The palette is a modal dialog. Base UI keeps focus inside it, Escape closes it and focus returns to the element that opened it.
- The dialog's title is hidden on screen but read by screen readers. It defaults to "Command palette".
- The search field takes focus when the palette opens. It still needs an `aria-label`, since the placeholder isn't a label.
- Focus stays in the field while the arrow keys move the highlight. The first item is always highlighted, so Enter runs it straight away.
- Icons in `leading` and the footer's key hints are hidden from screen readers. The palette doesn't bind a shortcut to open itself, so the app has to.

## `Command.Root`

Holds the palette's open state. Control it with `open` and `onOpenChange`.


## `Command.Trigger`

Opens the palette. Pass a `Button` through `render`.

- `xstyle` (`StyleXStyles`, web only): StyleX styles for the element.

## `Command.Popup`

The palette itself, up to 720px wide and 544px tall, placed near the top of the window. Put a `Command.Input`, a `Command.List` and an optional `Command.Footer` inside it.

- `title` (`string`, default `"Command palette"`): What the palette is for, read by screen readers and hidden on screen.
- `items` (`readonly ItemValue[]`, required): The values of the items currently in the list, in order. Keyboard navigation and `Command.Empty` follow it.
- `value` (`string | number | readonly string[]`): The search text. `onValueChange` reports each change as people type.
- `defaultValue` (`string | number | readonly string[]`): The search text the palette starts with, when you don't control it.
- `xstyle` (`StyleXStyles`, web only): StyleX styles for the palette's width, height, position, padding and motion.

## `Command.Input`

The search field at the top, with a search icon before it.

- `trailing` (`ReactNode`): Content at the end of the field, such as the shortcut that opens the palette.
- `xstyle` (`StyleXStyles`, web only): StyleX styles for its place in a layout, limited to margin, flex and grid placement.

## `Command.List`

Holds the groups and items, and scrolls when they don't fit.

- `xstyle` (`StyleXStyles`, web only): StyleX styles for its place in a layout, limited to margin, flex and grid placement.

## `Command.Group`

Groups related items under an optional heading.

- `heading` (`ReactNode`): A small heading above the group, read by screen readers as the group's name.
- `xstyle` (`StyleXStyles`, web only): StyleX styles for the element.

## `Command.Item`

One result. Run its action from `onClick`.

- `value` (`unknown`, required): The item's value. It has to match an entry in the popup's `items`.
- `leading` (`ReactNode`): An icon or other mark before the label. Screen readers skip it.
- `meta` (`ReactNode`): Secondary text at the end of the row, such as a file's folder.
- `cut` (`"label" | "meta"`, default `"label"`): What gives way first in a row too narrow for both. Pass `meta` for a file, whose name matters more than its folder.
- `shortcut` (`readonly string[]`): The keys of the command's shortcut, shown as keycaps at the end of the row.
- `xstyle` (`StyleXStyles`, web only): StyleX styles for its place in a layout, limited to margin, flex and grid placement.

## `Command.Separator`

A line between groups.

- `xstyle` (`StyleXStyles`, web only): StyleX styles for its place in a layout, limited to margin, flex and grid placement.

## `Command.Empty`

The message shown when `items` is empty, centred in the list. It takes no space while there are results.

- `xstyle` (`StyleXStyles`, web only): StyleX styles for its place in a layout, limited to margin, flex and grid placement.

## `Command.Footer`

A strip under the list with key hints for navigating, choosing and closing. It takes no children.

- `xstyle` (`StyleXStyles`, web only): StyleX styles for its place in a layout, limited to margin, flex and grid placement.

## `Command.Close`

Closes the palette. Pass a `Button` through `render`.

- `xstyle` (`StyleXStyles`, web only): StyleX styles for the element.
