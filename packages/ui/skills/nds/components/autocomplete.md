# Autocomplete

Import from `@nyte-ai/ui/autocomplete`.

Picks one value from a long list by typing to narrow it down. The trigger shows the current value and opens a popup with a search field above the list.

## Usage

- Use it for a searchable list inside another popup, such as a branch switcher in a `Popover`, or when the search field is the control. To pick a setting's value from a long list, such as a font, use a `Select` with `SelectFilterProvider`, which keeps the select's trigger and checkmark column.
- Pass `items` to `Autocomplete` and render the list from a function child of `AutocompleteList`, so only matching items show.
- For grouped items, pass the groups as `items`, give each `AutocompleteGroup` its own `items`, and render them with `AutocompleteCollection`.
- Set `autoHighlight` so Enter picks the first match, and pass `limit` when the list runs into the hundreds.
- To put the search inside another popup, such as a `Popover`, set `inline` and `open` on `Autocomplete` and `variant="inline"` on the input, list and items.
- Don't use it for actions. Use `Command` for a palette of commands, or a `Menu` with `MenuFilterProvider`.
- Don't mix the `popup` and `inline` variants in one autocomplete.
- Don't mount and unmount `AutocompleteEmpty` or `AutocompleteStatus`. Keep them in place and change their text, or screen readers miss the update.
- Don't use the placeholder as the field's label. Give `AutocompleteInput` an `aria-label`.

## Accessibility

- Base UI gives the input the `combobox` role and the list the `listbox` role. Focus stays in the input while the arrow keys move the highlight.
- Enter picks the highlighted item, Escape closes the popup and focus returns to the trigger.
- `AutocompleteEmpty` and `AutocompleteStatus` announce their text to screen readers when it changes.
- The trigger only shows the value, so give it an `aria-label` that names the field, such as "Font".
- `AutocompleteClear` has no content of its own. Give it an icon, and an `aria-label`, which the type requires.

## `Autocomplete`

Holds the chosen value, the search text and the open state. By default it filters `items` against the search text.


## `AutocompleteTrigger`

An outlined button with a chevron that opens the popup. Its children are the value it shows.

- `width` (`"standard" | "wide"`, default `"standard"`): How wide the trigger can grow before its value is cut off.
  - `"standard"`: Up to 180px.
  - `"wide"`: Up to the full width of its container.
- `xstyle` (`ButtonLayout`, web only): StyleX styles for the trigger's place in a layout, such as margin or width.

## `AutocompleteContent`

The popup, 280px wide and up to 320px tall. Put an `AutocompleteInput` first, then the list and its messages.

- `side` (`"top" | "bottom" | "left" | "right" | "inline-start" | "inline-end"`, default `"bottom"`): Which side of the trigger the popup opens on.
  - `"top"`: Above the trigger.
  - `"bottom"`: Below the trigger.
  - `"left"`: Left of the trigger.
  - `"right"`: Right of the trigger.
  - `"inline-start"`: Before the trigger in the reading direction.
  - `"inline-end"`: After the trigger in the reading direction.
- `align` (`"start" | "center" | "end"`, default `"start"`): How the popup lines up with the trigger along that side.
  - `"start"`: Lines up the popup's start edge with the trigger's.
  - `"center"`: Centres the popup on the trigger.
  - `"end"`: Lines up the popup's end edge with the trigger's.
- `sideOffset` (`number | OffsetFunction`): The gap between the trigger and the popup, in pixels. Defaults to 4.
- `xstyle` (`StyleXStyles`, web only): StyleX styles for the popup's width, height, padding, layout and motion.

## `AutocompleteInput`

The search field. Typing in it narrows the list.

- `variant` (`"popup" | "inline"`, default `"popup"`): Where the field sits.
  - `"popup"`: A 36px field with a divider below, for the top of `AutocompleteContent`.
  - `"inline"`: A row-height field without a divider, for an autocomplete inside another popup.
- `xstyle` (`StyleXStyles`, web only): StyleX styles for the field's place in a layout and its width.

## `AutocompleteList`

Holds the items and scrolls when they don't fit. Pass a function as children to render each matching item.

- `variant` (`"popup" | "inline"`, default `"popup"`): Where the list sits.
  - `"popup"`: Scrolls inside `AutocompleteContent`, with space above and below the items.
  - `"inline"`: Fills the rest of the popup it sits in, with items reaching close to its edges.
- `xstyle` (`StyleXStyles`, web only): StyleX styles for its place in a layout, limited to margin, flex and grid placement.

## `AutocompleteItem`

One option. A checkmark at the end of the row marks the chosen one.

- `variant` (`"popup" | "inline"`, default `"popup"`): Where the item sits. Match the list's variant.
  - `"popup"`: A full-width row with a small checkmark.
  - `"inline"`: A rounded row sized like a `Menu` item.
- `xstyle` (`StyleXStyles`, web only): StyleX styles for its place in a layout, limited to margin, flex and grid placement.

## `AutocompleteGroup`

Groups related options. Pass the group's own `items` and render them with `AutocompleteCollection`.


## `AutocompleteCollection`

Renders the matching items of the group it sits in, from a function child.


## `AutocompleteGroupLabel`

A small heading for an `AutocompleteGroup`.

- `xstyle` (`StyleXStyles`, web only): StyleX styles for its place in a layout, limited to margin, flex and grid placement.

## `AutocompleteSeparator`

A line between groups.

- `xstyle` (`StyleXStyles`, web only): StyleX styles for its place in a layout, limited to margin, flex and grid placement.

## `AutocompleteEmpty`

The message shown when nothing matches the search, such as "No branches match". It takes no space while the list has items.

- `xstyle` (`StyleXStyles`, web only): StyleX styles for its place in a layout, limited to margin, flex and grid placement.

## `AutocompleteStatus`

A message about the list itself, such as "Loading branches…". It takes no space while it's empty.

- `xstyle` (`StyleXStyles`, web only): StyleX styles for its place in a layout, limited to margin, flex and grid placement.

## `AutocompleteClear`

A button that clears the chosen value. It has a hit area of at least 28px.

- `aria-label` (`string`, required): The accessible name, such as "Clear model".
- `xstyle` (`StyleXStyles`, web only): StyleX styles for its place in a layout, limited to margin, flex and grid placement.
