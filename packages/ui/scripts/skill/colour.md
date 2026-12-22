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
