# Select

Import from `@nyte-ai/ui/select`.

Picks one value from a short list. The trigger always shows the current value, so use it for form fields and settings.

## Usage

- Pass `items` to `Select` so the trigger shows the chosen item's label instead of its raw value.
- Keep the list short enough to scan. For a long list people will search, such as fonts, use `Autocomplete`.
- Add a `description` to items whose labels alone don't explain the difference, such as permission modes.
- Set `alignItemWithTrigger={false}` on `SelectContent` when the list should open below the trigger instead of over it.
- Set `aria-invalid` on the trigger when the chosen value is no longer valid, such as a deleted branch.
- Don't use a select to run actions. Use `Menu`, whose items act when chosen.
- Don't use a select for two or three options that fit on screen. A `ToggleGroup` shows them all at once.
- Don't leave the trigger without a label. Pair it with a visible label or give it an `aria-label`.
- Don't use `variant="danger"` on an item unless choosing it deletes something or can't be undone.

## Accessibility

- Base UI gives the trigger the `combobox` role and the list the `listbox` role, and marks the chosen item as selected.
- Arrow keys move through the list, typing jumps to a matching item, Enter chooses and Escape closes. Focus returns to the trigger.
- Typing matches each item's `label`, so give items a plain-text `label` when their content isn't plain text.
- The trigger shows its invalid state with colour only. Explain the problem in text near the field as well.
- The trigger needs a name, from a visible label or an `aria-label`.

## `Select`

Holds the chosen value and the open state. Put a `SelectTrigger` and a `SelectContent` inside it.


## `SelectTrigger`

An outlined button that shows the current value and a chevron that turns when the list opens. Put a `SelectValue` inside it.

- `size` (`"sm" | "md" | "lg" | "xl"`, default `"md"`): The height of the trigger. Match the buttons and fields beside it.
  - `"sm"`: 24px, for headers and dense panels.
  - `"md"`: 28px, the default.
  - `"lg"`: 32px, for forms and dialogs.
  - `"xl"`: 36px, for a prominent field. It also uses a larger chevron.
- `width` (`"standard" | "wide"`, default `"standard"`): How wide the trigger can grow before its value is cut off.
  - `"standard"`: Up to 180px.
  - `"wide"`: Up to the full width of its container.
- `aria-invalid` (`boolean | "true" | "false" | "grammar" | "spelling"`): Marks the value as invalid. The trigger turns red to match.
- `xstyle` (`ButtonLayout`, web only): StyleX styles for the trigger's place in a layout, such as margin or width.

## `SelectValue`

Shows the chosen item's label inside the trigger. Pass `placeholder` for the text shown before anything is chosen, or a function as children to render the value yourself.


## `SelectContent`

The popup that holds the items. It is at least as wide as the trigger, up to 320px wide and 384px tall, and shows scroll arrows when the items don't fit.

- `side` (`"top" | "bottom" | "left" | "right" | "inline-start" | "inline-end"`, default `"bottom"`): Which side of the trigger the list opens on when it doesn't cover the trigger.
  - `"top"`: Above the trigger.
  - `"bottom"`: Below the trigger.
  - `"left"`: Left of the trigger.
  - `"right"`: Right of the trigger.
  - `"inline-start"`: Before the trigger in the reading direction.
  - `"inline-end"`: After the trigger in the reading direction.
- `align` (`"start" | "center" | "end"`, default `"start"`): How the list lines up with the trigger along that side.
  - `"start"`: Lines up the list's start edge with the trigger's.
  - `"center"`: Centres the list on the trigger.
  - `"end"`: Lines up the list's end edge with the trigger's.
- `sideOffset` (`number | OffsetFunction`): The gap between the trigger and the list, in pixels. Defaults to 4.
- `collisionAvoidance` (`CollisionAvoidance`): What the list does when it runs out of room. By default it flips to the opposite side and slides along the edge to stay on screen.
- `matchAnchorWidth` (`boolean`, default `false`): Makes the list exactly as wide as the trigger. Use it with item descriptions, which then wrap instead of widening the list.
- `xstyle` (`StyleXStyles`, web only): StyleX styles for the popup's width, height, padding, layout and motion.

## `SelectItem`

One option. A checkmark before the label marks the chosen one.

- `description` (`ReactNode`): A second line of secondary text under the label that explains the option.
- `variant` (`"default" | "danger"`, default `"default"`): How the item reads against the others.
  - `"default"`: Primary text.
  - `"danger"`: Red text and highlight, for an option that deletes or can't be undone.
- `xstyle` (`StyleXStyles`, web only): StyleX styles for its place in a layout, limited to margin, flex and grid placement.

## `SelectGroup`

Groups related options. Give it a `SelectGroupLabel`.


## `SelectGroupLabel`

A small heading for a `SelectGroup`, read by screen readers as the group's name.

- `xstyle` (`StyleXStyles`, web only): StyleX styles for its place in a layout, limited to margin, flex and grid placement.

## `SelectSeparator`

A line between groups of options.

- `inset` (`boolean`, default `false`): Starts the line at the item labels, past the checkmark column.
- `xstyle` (`StyleXStyles`, web only): StyleX styles for its place in a layout, limited to margin, flex and grid placement.
