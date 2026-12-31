## Token usage

| Step | Usage |
| --- | --- |
| `contentPrimary` | Body text and primary values |
| `contentSecondary` | Labels, navigation items, tool rows |
| `contentTertiary` | Secondary metadata, hints, placeholders, chevrons |
| `contentQuaternary` | Separators and idle icons (never text) |
| `contentDisabled` | Disabled controls only |

- Icons inherit their label's content step; use `contentQuaternary` for purely decorative or idle icons.
- Fills are translucent and step up with interaction state: `fillTertiary` (rest or hover), `fillSecondary` (selected, open, or pressed), `fillPrimary` (strong active state). Hover steps up one level; pressed steps up two.
- Strokes: `strokePrimary` for control boundaries requiring 3:1 contrast, `strokeSecondary` for strong/hovered borders, `strokeTertiary` for default borders, and `strokeQuaternary` for hairline dividers.
- Use `intent.danger` for errors; reserve `surfaceTheme.red` for categorical decoration and data series.
- Intent scopes do not recolor text that inherits color from an outer scope. Verify which token the element reads and check contrast against its actual background fill.
- Verify changes in both light and dark modes.

## Role by property

Each colour property takes its own family of roles. `nyte-design/color-role-property` enforces it in app code outside `packages/ui`.

| Property | Takes |
| --- | --- |
| `color`, `caretColor`, `textDecorationColor` | `content*` |
| `borderColor`, `outlineColor`, border and outline shorthands | `stroke*` |
| `backgroundColor` | `bg*`, `fill*`, the materials, `layer*`, `button*`, `chartSeries`, `windowWash` |

- `currentColor`, `transparent`, `inherit`, and `color-mix()` over the property's own roles also pass.
- Marks are the exception. A box one hairline thick (`strokeWidth.hairline`, `space.px`, or `1`) is a line and fills with a stroke or content role, as `Divider` does. A dot or capsule rounded with `radius.pill` fills with a content role, such as an unread dot in `contentAccent`. A colour-only variant in the same `create()` as such a mark follows it.
- A selected ring is `strokeAccent`; text and icons in an intent are `contentAccent`, never `strokeAccent`.
- A neutral data mark beside `chartSeries` is `fillPrimary`; a meter's bar is `bgInteractiveStrong`, as in `Meter`.
