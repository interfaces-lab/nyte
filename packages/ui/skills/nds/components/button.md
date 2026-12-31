# Button

Import from `@nyte-ai/ui/button`.

Starts an action when pressed. Use it for anything that changes state, opens something or submits a form. To go to another page, use a link.

## Usage

- Give each view at most one `solid` button, for the action people came to take.
- Write labels as verbs that name the result, such as "Save changes" or "Delete chat".
- Set `loading` while the action runs, so the button can't be pressed twice.
- Explain a disabled button with `disabledReason`, which shows on hover.
- Match the size of the controls in the same row.
- Take the shape from the surface: wrap the surface in a `ControlScope`, which draws its buttons as pills or with corners.
- Don't use a button to navigate. Use `ButtonLink`, which renders a real link.
- Don't use `tone="danger"` for an action that can be undone. Save red for loss.
- Don't put more than one `solid` button side by side. Make the others `outline` or `ghost`.
- Don't build a toggle from a button. Use `Toggle`, which reports its pressed state.

## Accessibility

- Renders a native `button`, so Enter and Space press it and it joins the tab order.
- An icon-only button needs `aria-label`. The type requires it, and the label also shows as a tooltip.
- A loading button sets `aria-busy` and stays focusable, so focus isn't lost while the action runs.
- A button with `disabledReason` stays focusable, so keyboard and screen reader users can reach the reason.
- Every size keeps a hit area of at least 24px with a mouse and 44px on touch screens, even when the button looks smaller.

## `Button`

A button that runs an action.

- `variant` (`"ghost" | "outline" | "solid" | "link"`, default `"ghost"`): How much the button stands out from what's around it.
  - `"ghost"`: No fill until hovered. For most actions in toolbars, rows and headers.
  - `"outline"`: A hairline border. For a secondary action beside a solid one.
  - `"solid"`: A filled button. For the one main action in a view or dialog.
  - `"link"`: Looks like inline text. For an action inside a sentence.
- `size` (`"2xs" | "xs" | "sm" | "md" | "lg"`, default `"md"`): The height of the button. Leave it out to take the size of the enclosing `ControlScope`, and set it only where a button differs from the controls beside it. Heights grow by 12px on touch screens.
  - `"2xs"`: 16px, for actions inside a dense row.
  - `"xs"`: 20px, for compact toolbars.
  - `"sm"`: 24px, for headers and panels.
  - `"md"`: 28px, the default outside a `ControlScope`.
  - `"lg"`: 32px, for forms, dialogs and a single prominent action.
- `tone` (`"neutral" | "primary" | "success" | "warning" | "danger"`, default `"neutral"`): Tints the button with an intent colour.
  - `"neutral"`: No tint.
  - `"primary"`: The accent colour, for the main action.
  - `"success"`: Green, for an action that confirms or completes.
  - `"warning"`: Yellow, for an action that needs care.
  - `"danger"`: Red, for an action that deletes or can't be undone.
- `iconOnly` (`boolean`, default `false`): Shows only the icon, in a square button. The button then needs an `aria-label`, which also becomes its tooltip.
- `icon` (`IconName`): An icon before the label.
- `iconEnd` (`IconName`): An icon after the label, such as a chevron.
- `children` (`ReactNode`): The label. Optional only when `iconOnly` is set.
- `aria-label` (`string`): The accessible name of an icon-only button, shown as its tooltip.
- `xstyle` (`ButtonLayout`, web only): StyleX styles for the button's place in a layout, such as margin or width.
- `loading` (`boolean`, default `false`): Shows a spinner in place of the label and blocks presses until it clears.
- `disabledReason` (`string`): Why the button is disabled. It shows as a tooltip, and the button stays focusable so everyone can read it. Only applies with `disabled`.

## `ButtonLink`

A link that looks like a button. Use it when pressing goes somewhere instead of doing something.

- `variant` (`"ghost" | "outline" | "solid" | "link"`, default `"ghost"`): How much the button stands out from what's around it.
  - `"ghost"`: No fill until hovered. For most actions in toolbars, rows and headers.
  - `"outline"`: A hairline border. For a secondary action beside a solid one.
  - `"solid"`: A filled button. For the one main action in a view or dialog.
  - `"link"`: Looks like inline text. For an action inside a sentence.
- `size` (`"2xs" | "xs" | "sm" | "md" | "lg"`, default `"md"`): The height of the button. Leave it out to take the size of the enclosing `ControlScope`, and set it only where a button differs from the controls beside it. Heights grow by 12px on touch screens.
  - `"2xs"`: 16px, for actions inside a dense row.
  - `"xs"`: 20px, for compact toolbars.
  - `"sm"`: 24px, for headers and panels.
  - `"md"`: 28px, the default outside a `ControlScope`.
  - `"lg"`: 32px, for forms, dialogs and a single prominent action.
- `tone` (`"neutral" | "primary" | "success" | "warning" | "danger"`, default `"neutral"`): Tints the button with an intent colour.
  - `"neutral"`: No tint.
  - `"primary"`: The accent colour, for the main action.
  - `"success"`: Green, for an action that confirms or completes.
  - `"warning"`: Yellow, for an action that needs care.
  - `"danger"`: Red, for an action that deletes or can't be undone.
- `iconOnly` (`boolean`, default `false`): Shows only the icon, in a square button. The button then needs an `aria-label`, which also becomes its tooltip.
- `icon` (`IconName`): An icon before the label.
- `iconEnd` (`IconName`): An icon after the label, such as a chevron.
- `children` (`ReactNode`): The label. Optional only when `iconOnly` is set.
- `aria-label` (`string`): The accessible name of an icon-only button, shown as its tooltip.
- `xstyle` (`ButtonLayout`, web only): StyleX styles for the button's place in a layout, such as margin or width.
- `href` (`string`, required): Where the link goes.

## `ButtonGroup`

Joins buttons into one segmented control, with shared edges and dividers between them. Use it for a few closely related actions.


## `PickerTrigger`

An outlined button that shows the current value and a chevron. Use it to open a menu or popover that picks a value.

- `width` (`"standard" | "wide"`, default `"standard"`): How wide the trigger can grow before its value is cut off.
  - `"standard"`: Up to 180px.
  - `"wide"`: Up to the full width of its container.

## `SplitButton.Root`

Holds a main action and a menu of related ones in one joined control. Put a `SplitButton.Main` and a `SplitButton.MenuTrigger` inside it.


## `SplitButton.Main`

The main action of a split button. It takes every `Button` prop.


## `SplitButton.MenuTrigger`

The chevron that opens the menu of related actions. Wrap it in a `MenuTrigger`, and give it an `aria-label` such as "More save options".

- `icon` (`IconName`, default `"chevron-down"`): The icon it shows.
- `aria-label` (`string`, required): The accessible name, shown as a tooltip.
