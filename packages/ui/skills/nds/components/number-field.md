# Number field

Import from `@nyte-ai/ui/number-field`.

Edits a number with minus and plus buttons on either side of the value. Use it for a small setting with a known range, such as a font size.

## Usage

- Set `min` and `max`. The buttons disable at the limits, and Home and End jump to them.
- Name the value with `aria-label` on `NumberFieldInput`, or `aria-labelledby` pointing at the setting's visible title.
- Save a setting in `onValueCommitted`. It fires when a button is released or the field loses focus, not on every keystroke.
- Widen `NumberFieldGroup` with `xstyle` when the value runs past a few digits. Its default width fits a short number.
- Don't use it when the exact number matters less than the feel, such as contrast. Use `Slider`.
- Don't use it for digits that aren't an amount, such as a port or a code. Stepping them makes no sense, so use an `Input`.
- Don't put words in the buttons. They're square and sized for one glyph.

## Accessibility

- The value is a text input with `aria-roledescription="Number field"`. Arrow keys step it, and Home and End jump to `min` and `max` when they're set.
- The buttons are named "Increase" and "Decrease" and stay out of the tab order, so the whole field is one tab stop.
- The value has no name of its own. Give `NumberFieldInput` an `aria-label` or `aria-labelledby`.
- The frame shows a focus ring while the value has focus.

## `NumberField`

Holds the value, its limits and its step. Put a `NumberFieldGroup` inside it. It renders no frame of its own.


## `NumberFieldGroup`

The frame that joins the decrement button, the value and the increment button in one row.

- `xstyle` (`Restyle<"NumberFieldGroup">`, web only): StyleX styles for the frame's margin, flex placement and width.

## `NumberFieldInput`

The editable value, centred in tabular figures so the digits don't shift as it changes.

- `xstyle` (`Restyle<"NumberFieldInput">`, web only): StyleX styles for the value's margin and flex placement.

## `NumberFieldDecrement`

Steps the value down. Put it first in the group.

- `children` (`ReactNode`): What the button shows. A minus sign when left out.
- `xstyle` (`Restyle<"NumberFieldDecrement">`, web only): StyleX styles for the button's margin and flex placement.

## `NumberFieldIncrement`

Steps the value up. Put it last in the group.

- `children` (`ReactNode`): What the button shows. A plus sign when left out.
- `xstyle` (`Restyle<"NumberFieldIncrement">`, web only): StyleX styles for the button's margin and flex placement.
