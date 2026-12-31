# Radius

Five named corners.

Import `radius` from `@nyte-ai/ui/styles/schema.stylex`.

| Token | Radius |
| --- | --- |
| `radius.indicator` | 4px |
| `radius.control` | 8px |
| `radius.card` | 12px |
| `radius.surface` | 16px |
| `radius.pill` | Fully round |

## Control shape

A surface sets the shape of its controls once, with `ControlScope` from `@nyte-ai/ui/control-scope`. No control takes a shape of its own.

| Surface | Shape |
| --- | --- |
| Settings pages, the composer, controls that float over content (scroll to bottom, tray pills) | `pill` |
| The workbench, toolbars, sidebars, dialogs, menus and popovers | corner radius: no `shape`, also the default outside a scope |

- In a pill scope, buttons, toggles, selects, `Input`, `InputGroup` and `PasswordField` have fully round ends, so a field takes the shape of its row. A `Textarea` keeps its corners.
- Pill buttons have 2px more padding at each end than rounded ones of the same size, and a field's start padding matches the pill button of its size.
- Dialogs, menus and popovers portal to the document body, outside every scope: they keep corners and controls of size `md` wherever they open from.
- The scope also sets the size a control takes when its caller passes none. Pass `size` only to a control that differs from the surface's.

```tsx
<ControlScope shape="pill" size="md">
  <SettingsPage />
</ControlScope>
```

## Rules

App code writes a corner only as a decision. `nyte-design/radius-scale` rejects any other `borderRadius` or corner longhand outside `packages/ui`.

- A corner is a `radius.*` handle, a component's own radius handle (`row.radius`, `menu.itemRadius`, `button.radiusSm`), `0`, or `inherit`.
- A nested corner is a `calc()` over those handles and `space.*` or `strokeWidth.hairline`, such as `calc(${radius.surface} - ${space.s1})` for a frame inset by `space.s1`.
- A circle or a capsule is `radius.pill`, never `"50%"`.
- A raw length takes the nearest step: 1px and 2px round to `0` or `radius.indicator`; a radius that was half the box's short side is a capsule and becomes `radius.pill`.
- Before styling a rounded box by hand, check whether a component already draws it: a muted group of rows is `Card variant="filled"`, a bordered panel is `Card variant="outline"`, a short status label is `Badge`.
