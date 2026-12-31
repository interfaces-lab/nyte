# Icon

Import from `@nyte-ai/ui/icon`.

Draws a named glyph from Nyte's icon set, outlined or filled, in the colour of the text around it. Use it beside text, or in a control that has no `icon` prop of its own.

## Usage

- Use a control's own `icon` prop when it has one, such as `Button`'s. It sizes the icon to the control and animates a change of name.
- Set `label` only when the icon carries meaning that no text nearby says, such as a lone warning sign.
- Use `IconSwap` for a glyph that changes in place to confirm an action, such as a copy icon turning into a checkmark.
- Use `variant="filled"` for a state that has to stand out in a row of outlined icons, such as a failed task.
- Use `PanelToggleIcon` on a button that shows or hides a panel, and pass whether the panel is open as `visible`.
- Use `FilterToggleIcon` on the button of a filter or view menu, and pass as `open` whether the menu is open or anything filters the list.
- Don't set a colour on an icon inside a `Button` or `Toolbar`. The icon takes the control's colour there and ignores its own.
- Don't give an icon a `label` inside a button that already has one. Screen readers would read both.
- Don't animate a change of glyph yourself. `IconSwap` does it, and fades plainly when reduced motion is on.
- Don't use `SplitPreviewIcon` outside a `Button`, `Row` or menu item. Its new pane only shows when one of those is hovered or focused.

## Accessibility

- Without `label`, an icon has `aria-hidden`. With `label`, it's an image with that name.
- `PanelToggleIcon`, `FilterToggleIcon` and `SplitPreviewIcon` are always hidden. The button around them needs an `aria-label`, such as "Hide sidebar", that changes with the panel's state.
- With reduced motion on, `IconSwap` only fades, `PanelToggleIcon` and `FilterToggleIcon` snap to their new state, and `SplitPreviewIcon` shows its pane without growing it.

## `Icon`

One glyph, centred in a square of its size.

- `name` (`IconName`, required): Which glyph to draw, from Nyte's icon set. With `variant="filled"`, only names that have a filled version.
- `variant` (`"outlined" | "filled"`, default `"outlined"`): Whether the glyph is drawn in lines or solid.
  - `"outlined"`: Line strokes, for most icons.
  - `"filled"`: Solid shapes, for a state that has to stand out among outlined icons.
- `size` (`"2xs" | "xs" | "sm" | "md" | "lg"`, default `"md"`): The icon's width and height.
  - `"2xs"`: 10px.
  - `"xs"`: 12px.
  - `"sm"`: 14px.
  - `"md"`: 16px, the default.
  - `"lg"`: 20px.
- `label` (`string`): The icon's accessible name. Leave it off when text nearby already says what the icon means.
- `xstyle` (`Restyle<"Icon">`, web only): StyleX styles for the icon's place in a layout and its colour. Inside a `Button` or `Toolbar` the icon takes the control's colour instead.

## `IconSwap`

An icon that crossfades to its new glyph when `name` or `variant` changes. The first glyph shows without animating. It takes the same props as `Icon`.

- `name` (`IconName`, required): Which glyph to draw, from Nyte's icon set. With `variant="filled"`, only names that have a filled version.
- `variant` (`"outlined" | "filled"`, default `"outlined"`): Whether the glyph is drawn in lines or solid.
  - `"outlined"`: Line strokes, for most icons.
  - `"filled"`: Solid shapes, for a state that has to stand out among outlined icons.
- `size` (`"2xs" | "xs" | "sm" | "md" | "lg"`, default `"md"`): The icon's width and height.
  - `"2xs"`: 10px.
  - `"xs"`: 12px.
  - `"sm"`: 14px.
  - `"md"`: 16px, the default.
  - `"lg"`: 20px.
- `label` (`string`): The icon's accessible name. Leave it off when text nearby already says what the icon means.
- `xstyle` (`Restyle<"Icon">`, web only): StyleX styles for the icon's place in a layout and its colour. Inside a `Button` or `Toolbar` the icon takes the control's colour instead.

## `ControlGlyphs`

Makes every `Icon` inside take the text colour of the control around it, at full opacity. `Button` and `Toolbar` already wrap their content in it, so you only need it when building a new control.

- `children` (`ReactNode`, required): The control's content.

## `PanelToggleIcon`

A window with a panel on one side. The panel grows in when `visible` turns true and shrinks away when it turns false.

- `side` (`"left" | "right" | "bottom"`, required): Which edge of the window the panel is on.
  - `"left"`: A sidebar on the left.
  - `"right"`: A panel on the right.
  - `"bottom"`: A panel along the bottom.
- `visible` (`boolean`, required): Whether the panel is open. Changing it animates the panel.
- `size` (`"2xs" | "xs" | "sm" | "md" | "lg"`, default `"md"`): The icon's width and height.
  - `"2xs"`: 10px.
  - `"xs"`: 12px.
  - `"sm"`: 14px.
  - `"md"`: 16px, the default.
  - `"lg"`: 20px.

## `FilterToggleIcon`

Three even lines in a circle. When `open` turns true they narrow, top to bottom, into a funnel; when it turns false they widen back.

- `open` (`boolean`, required): Whether the filter it stands for is open. Changing it animates the lines.
- `size` (`"2xs" | "xs" | "sm" | "md" | "lg"`, default `"md"`): The icon's width and height.
  - `"2xs"`: 10px.
  - `"xs"`: 12px.
  - `"sm"`: 14px.
  - `"md"`: 16px, the default.
  - `"lg"`: 20px.

## `SplitPreviewIcon`

A window with a divider. The new pane fills in when the control around it is hovered or focused, to preview the split before it happens.

- `side` (`"right" | "down"`, required): Where the new pane opens.
  - `"right"`: Beside the current one, on the right.
  - `"down"`: Below the current one.
- `size` (`"2xs" | "xs" | "sm" | "md" | "lg"`, default `"md"`): The icon's width and height.
  - `"2xs"`: 10px.
  - `"xs"`: 12px.
  - `"sm"`: 14px.
  - `"md"`: 16px, the default.
  - `"lg"`: 20px.
