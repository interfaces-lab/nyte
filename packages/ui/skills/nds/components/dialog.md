# Dialog

Import from `@nyte-ai/ui/dialog`.

A centered dialog, swipeable sheet, side drawer or full-screen page. Choose a placement on the root. Touch and trackpad gestures use native scroll snapping. A spring moves the panel when it opens, changes height or closes.

## Usage

- Give every dialog a `Dialog.Title`. It names the dialog for screen readers, so keep it even when the design has no visible heading and hide it with a visually hidden style.
- Set `placement="bottom"` and `snapPoints={[0.5, 1]}` for a sheet that opens halfway and expands to full height.
- Keep the title, handle and close button outside `Dialog.Scroll` so they stay visible. Always offer a way to close without swiping.
- Put the buttons in `Dialog.Footer`, with Cancel first and the one `solid` action last.
- Wrap fields in a `form` inside `Dialog.Popup` and make the main action `type="submit"`, so Enter submits.
- While a save runs, ignore close requests in `onOpenChange`, set `aria-busy` on `Dialog.Popup`, and set `loading` on the main button.
- Use `Dialog.Close` with `render={<Button />}` for any button that only closes the dialog.
- Don't build a confirm step for a destructive action from these parts. Use `ConfirmDialog`, which focuses Cancel and can't be dismissed by a stray click.
- Don't open a dialog for a message that needs no answer. Use a toast, or show it inline.
- Don't wrap `Dialog.Popup` in a portal or add a backdrop. It renders both itself.
- Don't change the popup's background or border. Use size and gap overrides on swipeable panels so the gesture controls their movement.

## Accessibility

- The popup has the `dialog` role and is modal by default. Focus moves into it on open, stays inside it while open, and returns to the trigger on close.
- `Dialog.Title` labels the popup and `Dialog.Description` describes it.
- Escape and a click on the backdrop close it. Handle `onOpenChange` to refuse while work is in progress.
- Centered forms focus the first focusable element on keyboard or mouse open. Swipeable panels focus the popup. Pass `initialFocus` to `Dialog.Popup` when that isn't the right starting point, such as a text field further down.
- With several snap points, the handle is a slider. Use arrow keys to change height, or Home and End for the smallest and largest heights.
- Reduced motion skips the spring.
- A dialog opened from a menu item has no trigger left to return to. Pass `finalFocus` to `Dialog.Popup` with a ref to a sensible place.

## `Dialog.Root`

Holds the dialog's open state and renders nothing itself. Pass `open` and `onOpenChange` to control it, or leave them out and use `Dialog.Trigger`.

- `placement` (`"bottom" | "top" | "left" | "right" | "center"`, default `"center"`): Where the panel rests. Edge panels slide in and swipe back toward the same edge.
  - `"bottom"`: Bottom edge. Swipe down.
  - `"top"`: Top edge. Swipe up.
  - `"left"`: Left sidebar. Swipe left.
  - `"right"`: Right sidebar. Swipe right.
  - `"center"`: Centered dialog. Set swipeDirection to up for a swipeable card.
- `swipeDirection` (`"up"`): Give a centered dialog an upward swipe to dismiss it.
  - `"up"`: Slide from the top and swipe up to dismiss.
- `modal` (`boolean | "trap-focus"`, default `true`): By default the sheet traps focus and blocks page interaction. Set false to leave the page interactive.
- `disablePointerDismissal` (`boolean`, default `false`): Keep the panel open on an outside press.
- `snapPoints` (`(number | string)[]`): Heights for bottom placement, smallest first. Use fractions of the viewport up to 1, numbers above 1 for pixels, or lengths in px or rem.
- `defaultSnapPoint` (`number | string`): Initial height. Defaults to the first snap point.
- `snapPoint` (`number | string`): The controlled height, one of the snap points.
- `onSnapPointChange` (`(point: number | string) => void`): Receives the height when a gesture settles, the handle changes the height or the sheet resets on close.
- `snapToSequentialPoints` (`boolean`, default `false`): Limit how far a quick flick can skip through the heights.

## `Dialog.Trigger`

Opens the dialog when pressed. Render a `Button` through it with `render={<Button />}`.

- `xstyle` (`XStyle`, web only): StyleX styles for the trigger.

## `Dialog.Popup`

Renders the panel and its portal. Centered dialogs are up to 448px wide. Edge placements add a viewport that accounts for the on-screen keyboard. Pass `initialFocus` or `finalFocus` to direct focus.

- `variant` (`"detached" | "page"`): How the panel fits the window.
  - `"detached"`: Leaves space between the panel and the edges of the window.
  - `"page"`: Fills the window and slides in from the chosen edge.
- `tint` (`"gray" | "brown" | "orange" | "yellow" | "green" | "blue" | "purple" | "pink" | "red" | "teal"`): Tints the dialog's background, borders and text with a hue.
  - `"gray"`: Grey.
  - `"brown"`: Brown.
  - `"orange"`: Orange.
  - `"yellow"`: Yellow.
  - `"green"`: Green.
  - `"blue"`: Blue.
  - `"purple"`: Purple.
  - `"pink"`: Pink.
  - `"red"`: Red.
  - `"teal"`: Teal.
- `xstyle` (`Restyle<"Dialog.Popup">`, web only): StyleX styles for the panel's size, position, padding, gap and alignment, such as a wider `width` for a form.

## `Dialog.Header`

Stacks the title and description with a small gap between them.

- `xstyle` (`Restyle<"Dialog.Header">`, web only): StyleX styles for the header's margin and place in the layout.

## `Dialog.Title`

The dialog's heading, in large medium-weight text. It also labels the dialog for screen readers.

- `xstyle` (`Restyle<"Dialog.Title">`, web only): StyleX styles for the title's layout, width, text and colour.

## `Dialog.Description`

A sentence or two under the title, in secondary text. It also describes the dialog for screen readers.

- `xstyle` (`Restyle<"Dialog.Description">`, web only): StyleX styles for the description's layout, width, text and colour.

## `Dialog.Footer`

Lays out the dialog's buttons side by side in equal widths. When the dialog is 320px wide or less, they stack instead.

- `xstyle` (`Restyle<"Dialog.Footer">`, web only): StyleX styles for the footer's margin and place in the layout.

## `Dialog.Handle`

Drag to resize or dismiss. Press to step to the next height or close from the last one.


## `Dialog.Scroll`

The scrollable body. Expand a bottom sheet before scrolling the list. Keyboard focus inside the body expands the sheet.

- `xstyle` (`Restyle<"Dialog.Scroll">`, web only): StyleX styles for the body layout and contents.

## `Dialog.Close`

Closes the dialog when pressed. Render a `Button` through it with `render={<Button />}`.

- `xstyle` (`XStyle`, web only): StyleX styles for the close button.
