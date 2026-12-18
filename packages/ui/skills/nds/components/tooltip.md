# Tooltip

Import from `@nyte-ai/ui/tooltip`.

A short label that appears beside a control on hover or keyboard focus. Use it to name an icon-only button and to show its keyboard shortcut.

## Usage

- Wrap the app in one `TooltipProvider`. Inside it, moving from one trigger to the next opens the next tooltip at once instead of waiting again.
- Use the same words as the trigger's `aria-label`, such as "Copy output".
- Pass a keyboard shortcut as `shortcut`, one key per item, such as `["⌘", "C"]`. It renders as keycaps after the label.
- Keep it to a few words. The tooltip wraps at 260px.
- Don't put links or buttons in a tooltip. Keyboard users can't move focus into it. Use `Popover`.
- Don't use it for anything people need to finish a task. Touch screens have no hover, so put that text on the page.
- Don't use a tooltip to explain a disabled button. Set `disabledReason` on the `Button`.
- Don't repeat a label that is already visible on the trigger.

## Accessibility

- The tooltip opens on hover and on keyboard focus, and Escape closes it.
- The tooltip isn't linked to its trigger, so screen readers don't read it. The trigger needs its own accessible name, such as an `aria-label` with the same words.
- `TooltipTrigger` removes the trigger's `title`, so the browser's own tooltip doesn't show on top of this one.
- With reduced motion, the tooltip appears without a transition.

## `TooltipProvider`

Sets the timing for every tooltip inside it. Put one near the root of the app. Without it, each tooltip waits Base UI's default of 600ms before opening.

- `delay` (`number`, default `300`): How long the pointer rests on a trigger before its tooltip opens, in milliseconds.
- `closeDelay` (`number`, default `100`): How long a tooltip stays open after the pointer leaves, in milliseconds.
- `timeout` (`number`, default `200`): For how long after one tooltip closes the next one opens without `delay`, in milliseconds.

## `Tooltip`

Holds one tooltip's open state and renders nothing itself. Put a `TooltipTrigger` and a `TooltipContent` inside.


## `TooltipTrigger`

The control the tooltip belongs to. Render a `Button` through it with `render={<Button />}`.


## `TooltipContent`

The tooltip itself. It renders its own portal and positioner, so it takes the placement props directly.

- `side` (`"top" | "bottom" | "left" | "right" | "inline-start" | "inline-end"`, default `"bottom"`): Which side of the trigger the tooltip opens on. It flips when there isn't room.
  - `"top"`: Above the trigger.
  - `"bottom"`: Below the trigger.
  - `"left"`: To the left of the trigger.
  - `"right"`: To the right of the trigger.
  - `"inline-start"`: Before the trigger in reading order, left in left-to-right text.
  - `"inline-end"`: After the trigger in reading order, right in left-to-right text.
- `align` (`"start" | "center" | "end"`, default `"center"`): How the tooltip lines up with the trigger along that side.
  - `"start"`: With the trigger's start edge.
  - `"center"`: Centred on the trigger.
  - `"end"`: With the trigger's end edge.
- `sideOffset` (`number | OffsetFunction`): The gap between the trigger and the tooltip, in pixels. Nyte sets 6.
- `shortcut` (`readonly string[]`): The keys of the trigger's keyboard shortcut, one per item. They show as keycaps after the label.
- `xstyle` (`Restyle<"TooltipContent">`, web only): StyleX styles for the tooltip's width, height, padding, content layout and motion.
