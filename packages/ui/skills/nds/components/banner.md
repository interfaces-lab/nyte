# Banner

Import from `@nyte-ai/ui/banner`.

A message across the top of a pane or view about the whole of it, such as a terminal whose shell exited or a page that failed to load. It can offer one action and a button to dismiss it.

## Usage

- Place it at the top of the pane it's about, above the content, and remove it when the problem is gone.
- Say what happened in one short sentence, and put what to do about it in `action`, such as a Restart button.
- Pick the tone by meaning: `"danger"` for a failure, `"warning"` for something that needs attention, `"success"` for something that finished, and `"info"` for something worth knowing.
- Give a tone an `icon` too, such as `warning` or `circle-info`, so the message doesn't rely on colour alone.
- Set `onDismiss` when people can carry on without acting on the message.
- Don't use a Banner for a message about one field or one item. Put that next to the item.
- Don't use a Banner to confirm an action that just finished. Use a toast.
- Don't stack several banners in one pane. Show the most important one.
- Don't put more than one action in it. Link to a dialog or a page when there is more to do.

## Accessibility

- A `"danger"` banner has `role="alert"`, so screen readers announce it at once. Every other tone has `role="status"`, which they announce when they are idle. Pass `role` to change it.
- The dismiss button is named by `dismissLabel`. Name what it dismisses when a view can show more than one banner, such as "Dismiss browser error".

## `Banner`

The banner. Its children are the message. It takes a `div`'s props and draws a hairline under itself.

- `tone` (`"neutral" | "info" | "success" | "warning" | "danger"`, default `"neutral"`): The colour of the icon, and of the text for a danger banner.
  - `"neutral"`: Grey. The default.
  - `"info"`: Blue, for something worth knowing.
  - `"success"`: Green, for something that finished.
  - `"warning"`: Amber, for something that needs attention.
  - `"danger"`: Red, for a failure. The banner is announced at once.
- `icon` (`IconName`): An icon before the message, in the tone's colour.
- `action` (`ReactNode`): One control after the message, usually a small outline `Button` such as "Try again".
- `onDismiss` (`() => void`): Shows a close button at the end and runs when it's pressed.
- `dismissLabel` (`string`, default `"Dismiss"`): The accessible name of the close button.
- `xstyle` (`Restyle<"Banner">`, web only): StyleX styles for the banner's place in a layout, such as a margin.
