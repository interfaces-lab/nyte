# Context menu

Import from `@nyte-ai/ui/context-menu`.

A menu of actions for the thing under the pointer, opened by right click or a long press. Use it for actions on a row, a pane or a file, next to a visible way to reach the same actions.

## Usage

- Offer the same actions somewhere visible too, such as a menu button on the row. People who don't right click won't find a context menu.
- Put the most used actions first, and a destructive one last, after a `ContextMenuSeparator`, with `variant="danger"`.
- Show an action's keyboard shortcut in `meta`, such as "⌘R".
- End a label with an ellipsis when the item opens a dialog that asks for more, such as "Rename Chat…".
- Name the menu with `aria-label` on `ContextMenuContent`, such as the name of the thing it acts on.
- Don't put an action only in a context menu. Keyboard and touch users may never open it.
- Don't use it for a menu that opens from a button. Use `Menu`, which places the menu against the button.
- Don't write long labels. The menu is at most 320px wide and cuts a long label off with an ellipsis.
- Don't use radio or checkbox items to run commands. Use them only for a value that stays chosen, such as which project a chat is in.

## Accessibility

- The menu has the `menu` role and its items the matching item roles. Arrow keys move between items, typing jumps to a label, Enter runs an item, and Escape closes the menu.
- On touch screens, a press held for half a second opens it.
- The trigger isn't focusable on its own and has no visible control. Make sure keyboard users can reach the same actions another way.
- Radio and checkbox items report their checked state, and a submenu trigger reports whether its submenu is open.

## `ContextMenu`

Holds the menu's open state and renders nothing itself. Put a `ContextMenuTrigger` and a `ContextMenuContent` inside.


## `ContextMenuTrigger`

The area that opens the menu on right click or long press. Render the row or pane through it with `render`. It gets `data-popup-open` while the menu is open, so it can show as selected.


## `ContextMenuContent`

The menu itself, opened at the pointer. It renders its own portal and positioner, and has Nyte's floating background, border and shadow.

- `collisionAvoidance` (`{ side?, align?, fallbackAxisSide? }`): What the menu does when it would run off the window. Nyte flips it to the other side of the pointer, on both axes, so it stays next to where the user clicked.
- `xstyle` (`Restyle<"MenuContent">`, web only): StyleX styles for the menu's width, height, padding, content layout and motion.

## `ContextMenuGroup`

Groups related items. Give it a `ContextMenuGroupLabel` to name the group.


## `ContextMenuGroupLabel`

A small heading for a group of items, in tertiary text.

- `inset` (`boolean`, default `false`): Indents the label to line up with item labels, past the icon column.
- `xstyle` (`Restyle<"MenuGroupLabel">`, web only): StyleX styles for the label's margin and place in the layout.

## `ContextMenuItem`

An action in the menu. Run it in `onClick`.

- `icon` (`IconName`): An icon in the item's icon column.
- `leading` (`ReactNode`): Any element in the icon column instead of `icon`, such as a status mark.
- `meta` (`ReactNode`): Text at the end of the row, such as a shortcut like "⌘P".
- `layout` (`"menu" | "plain" | "action"`, default `"menu"`): How the item arranges its icon, label and `meta`.
  - `"menu"`: An icon column, then the label, then `meta`. Labels line up whether or not an item has an icon.
  - `"plain"`: No icon column. For a submenu of plain choices, such as what to copy.
  - `"action"`: A compact, centred item in small text. For an inline action beside a group label, such as Reset.
- `xstyle` (`Restyle<"MenuItem">`, web only): StyleX styles for the item's margin and place in the layout.
- `variant` (`"default" | "danger" | "quiet"`, default `"default"`): How the item's text reads.
  - `"default"`: Primary text.
  - `"danger"`: Red text, for an action that deletes or can't be undone.
  - `"quiet"`: Secondary text that turns primary when highlighted, for a minor action such as a link to settings.

## `ContextMenuLinkItem`

An item that is a link. Use it when choosing the item goes to a URL.

- `icon` (`IconName`): An icon in the item's icon column.
- `leading` (`ReactNode`): Any element in the icon column instead of `icon`, such as a status mark.
- `meta` (`ReactNode`): Text at the end of the row, such as a shortcut like "⌘P".
- `layout` (`"menu" | "plain" | "action"`, default `"menu"`): How the item arranges its icon, label and `meta`.
  - `"menu"`: An icon column, then the label, then `meta`. Labels line up whether or not an item has an icon.
  - `"plain"`: No icon column. For a submenu of plain choices, such as what to copy.
  - `"action"`: A compact, centred item in small text. For an inline action beside a group label, such as Reset.
- `xstyle` (`Restyle<"MenuItem">`, web only): StyleX styles for the item's margin and place in the layout.

## `ContextMenuRadioItem`

One choice in a `ContextMenuRadioGroup`. A checkmark shows after the label when it is chosen.

- `icon` (`IconName`): An icon in the item's icon column.
- `leading` (`ReactNode`): Any element in the icon column instead of `icon`, such as a status mark.
- `meta` (`ReactNode`): Text at the end of the row, such as a shortcut like "⌘P".
- `layout` (`"menu" | "plain" | "action"`, default `"menu"`): How the item arranges its icon, label and `meta`.
  - `"menu"`: An icon column, then the label, then `meta`. Labels line up whether or not an item has an icon.
  - `"plain"`: No icon column. For a submenu of plain choices, such as what to copy.
  - `"action"`: A compact, centred item in small text. For an inline action beside a group label, such as Reset.
- `xstyle` (`Restyle<"MenuItem">`, web only): StyleX styles for the item's margin and place in the layout.
- `closeOnClick` (`boolean`, default `true`): Closes the menu once the item is chosen.

## `ContextMenuRadioGroup`

Holds a set of radio items where one is chosen. Pass `value` and `onValueChange`.


## `ContextMenuCheckboxItem`

An item that turns a setting on or off. A checkmark shows after the label when it is on.

- `icon` (`IconName`): An icon in the item's icon column.
- `leading` (`ReactNode`): Any element in the icon column instead of `icon`, such as a status mark.
- `meta` (`ReactNode`): Text at the end of the row, such as a shortcut like "⌘P".
- `layout` (`"menu" | "plain" | "action"`, default `"menu"`): How the item arranges its icon, label and `meta`.
  - `"menu"`: An icon column, then the label, then `meta`. Labels line up whether or not an item has an icon.
  - `"plain"`: No icon column. For a submenu of plain choices, such as what to copy.
  - `"action"`: A compact, centred item in small text. For an inline action beside a group label, such as Reset.
- `xstyle` (`Restyle<"MenuItem">`, web only): StyleX styles for the item's margin and place in the layout.

## `ContextMenuSub`

Holds a submenu. Put a `ContextMenuSubTrigger` and a `ContextMenuSubContent` inside.


## `ContextMenuSubTrigger`

The item that opens a submenu. A chevron shows at the end of the row.

- `icon` (`IconName`): An icon in the item's icon column.
- `leading` (`ReactNode`): Any element in the icon column instead of `icon`, such as a status mark.
- `meta` (`ReactNode`): Replaces the chevron and `value` with your own content.
- `layout` (`"menu" | "plain" | "action"`, default `"menu"`): How the item arranges its icon, label and `meta`.
  - `"menu"`: An icon column, then the label, then `meta`. Labels line up whether or not an item has an icon.
  - `"plain"`: No icon column. For a submenu of plain choices, such as what to copy.
  - `"action"`: A compact, centred item in small text. For an inline action beside a group label, such as Reset.
- `xstyle` (`Restyle<"MenuItem">`, web only): StyleX styles for the item's margin and place in the layout.
- `value` (`ReactNode`): The submenu's current choice, shown before the chevron, such as the project a chat is in.

## `ContextMenuSubContent`

The submenu. It opens beside its trigger, with its first item lined up with the trigger, and a nested submenu opens on the same side its parent did.

- `sideOffset` (`number | OffsetFunction`): The gap between the trigger and the submenu, in pixels. Nyte sets 6.
- `xstyle` (`Restyle<"MenuSubContent">`, web only): StyleX styles for the submenu's width, height, padding, content layout and motion.

## `ContextMenuSeparator`

A line between groups of items. By default it runs the full width of the menu.

- `inset` (`boolean`, default `false`): Keeps the line inside the menu's padding instead of running edge to edge.
- `xstyle` (`Restyle<"MenuSeparator">`, web only): StyleX styles for the separator's margin and place in the layout.
