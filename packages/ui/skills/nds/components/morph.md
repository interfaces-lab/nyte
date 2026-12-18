# Morph

Import from `@nyte-ai/ui/morph`.

A modal dialog that grows out of its trigger and shrinks back into it when it closes. Use it when the trigger and the dialog show the same thing at two sizes, such as an image thumbnail that opens the image viewer.

## Usage

- Control it with `open` and `onOpenChange` on `Morph.Root`. The animation starts from `open`, so the root requires it.
- Style `Morph.Popup` yourself, with a background, corner radius, padding and shadow. It comes with none, so it can match what the trigger shows.
- Put `Morph.Backdrop` and then `Morph.Popup` inside `Morph.Portal`.
- Give it a `Morph.Title`, hidden with a visually hidden style when the view has no heading.
- Give each `Morph.Root` one `Morph.Trigger`. The popup grows from the trigger that shares its root.
- Don't use it for an ordinary dialog. Use `Dialog`, which looks the same across Nyte and needs no styling.
- Don't pass `render` to `Morph.Trigger`, `Morph.Backdrop` or `Morph.Popup`. They render their own animated elements and ignore it.
- Don't put a `TooltipTrigger` inside `Morph.Trigger`. Render `Morph.Trigger` through the tooltip trigger's `render` instead, so there is one button.

## Accessibility

- It is a Base UI dialog underneath. The popup has the `dialog` role, keeps focus inside while open, and returns focus to the trigger when it closes.
- Escape and a click on the backdrop close it.
- `Morph.Trigger` renders a native `button`. When it shows only an image, give it an `aria-label`, such as "Preview screenshot.png".
- With reduced motion, the popup fades in place instead of growing from the trigger.

## `Morph.Root`

Holds the open state and the shared layout id that links the trigger to the popup. It renders nothing itself.

- `open` (`boolean`, required): Whether the popup shows. Pair it with `onOpenChange`.

## `Morph.Trigger`

The button the popup grows out of. While the popup is open or animating, it sits above the backdrop so the morph stays visible.

- `xstyle` (`XStyle`, web only): StyleX styles for the button. It has no Nyte styles, so style it fully.

## `Morph.Portal`

Moves the backdrop and popup to the end of the document while open, and keeps them mounted until they finish animating out.


## `Morph.Backdrop`

Dims the page behind the popup. It fades in and out.

- `xstyle` (`XStyle`, web only): StyleX styles for the backdrop, such as hiding it while something is dragged out.

## `Morph.Popup`

The panel that grows out of the trigger. It is centred in the window and has no background, border or padding of its own.

- `xstyle` (`XStyle`, web only): StyleX styles for the panel, including its size, background, radius and shadow.

## `Morph.Close`

Closes the popup when pressed. Render a `Button` through it with `render={<Button />}`.

- `xstyle` (`XStyle`, web only): StyleX styles for the close button.

## `Morph.Title`

The popup's heading. It labels the dialog for screen readers and has no styles of its own.

- `xstyle` (`XStyle`, web only): StyleX styles for the title.

## `Morph.Description`

Text that describes the popup, linked to it for screen readers. It has no styles of its own.

- `xstyle` (`XStyle`, web only): StyleX styles for the description.
