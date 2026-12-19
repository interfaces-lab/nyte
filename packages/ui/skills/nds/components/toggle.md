# Toggle

Import from `@nyte-ai/ui/toggle`.

A button that stays pressed until it's pressed again. Use it in a toolbar or header to turn a view or tool on and off, such as the terminal panel.

## Usage

- Use a toggle for a state people switch while they work, such as a panel, a pin or a drawing tool.
- Use `indicator="glyph"` when the icon already shows the state, such as a panel icon drawn open or closed, so the toggle doesn't add a fill.
- Drive it with `pressed` and `onPressedChange` when the state lives elsewhere, such as whether the sidebar is open, so a shortcut and the toggle stay in step.
- Put toggles that pick one of a few views in a `ToggleGroup`, so they share a frame and one tab stop.
- Don't use a toggle for a setting on a settings page. Use `Switch`.
- Don't use a toggle for an action that runs once, such as refresh. Use `Button`.
- Don't swap the label between states, such as "Show terminal" and "Hide terminal". Name the thing, such as "Terminal", and let the pressed state say the rest.

## Accessibility

- Renders a native `button` with `aria-pressed`, so screen readers announce whether it's on.
- An icon-only toggle needs `aria-label`. The type requires it, and the label also shows as a tooltip.
- In forced colours mode a pressed toggle draws a system-colour border, since its fill doesn't show there.

## `Toggle`

A button with a pressed state. Inside a `ToggleGroup`, give it a `value` and the group tracks which toggles are pressed.

- `indicator` (`"fill" | "glyph"`, default `"fill"`): How the toggle shows that it's pressed.
  - `"fill"`: A fill behind the pressed toggle.
  - `"glyph"`: No fill on hover or press. The glyph turns from secondary to primary, so the icon itself has to show the state.
- `size` (`"2xs" | "xs" | "sm" | "md" | "lg" | "xl"`, default `"md"`): The height of the toggle. Use the same size as the buttons beside it.
  - `"2xs"`: 16px, for controls inside a dense row.
  - `"xs"`: 20px, for compact toolbars.
  - `"sm"`: 24px, for headers, panels and toggle groups.
  - `"md"`: 28px, the default.
  - `"lg"`: 32px, for tool trays.
  - `"xl"`: 36px, for a single prominent toggle.
- `tone` (`"neutral" | "primary" | "success" | "warning" | "danger"`, default `"neutral"`): Tints the toggle with an intent colour.
  - `"neutral"`: No tint.
  - `"primary"`: The accent colour.
  - `"success"`: Green.
  - `"warning"`: Yellow.
  - `"danger"`: Red.
- `pill` (`boolean`, default `false`): Fully rounded ends instead of the size's corner radius.
- `iconOnly` (`boolean`, default `false`): Shows only the icon, in a square toggle. It then needs an `aria-label`, which also becomes its tooltip.
- `icon` (`IconName`): An icon before the label.
- `iconEnd` (`IconName`): An icon after the label, such as a chevron. Hidden when `iconOnly` is set.
- `children` (`ReactNode`): The label. Optional only when `iconOnly` is set.
- `aria-label` (`string`): The accessible name of an icon-only toggle, shown as its tooltip.
- `xstyle` (`ButtonLayout`, web only): StyleX styles for the toggle's place in a layout, such as margin or width.
