## How to use the steps

| Step | Use |
| --- | --- |
| `contentPrimary` | Body text and values |
| `contentSecondary` | Labels, navigation, tool rows |
| `contentTertiary` | Details, hints, placeholders, chevrons |
| `contentQuaternary` | Separators and idle icons, never text |
| `contentDisabled` | Disabled controls only |

- Icons take their label's step. Only decoration drops to `contentQuaternary`.
- Fills are translucent and step up with state: `fillTertiary` at rest or on hover, `fillSecondary` when selected, open or pressed, and `fillPrimary` for a strong active state. Hover steps up one, pressed steps up two.
- Strokes: `strokePrimary` for a control boundary that needs 3:1 contrast, `strokeSecondary` for a strong or hovered border, `strokeTertiary` for a default border and `strokeQuaternary` for a hairline divider.
- Use `intent.danger` for errors. `surfaceTheme.red` is for decoration and data.
- An intent scope doesn't recolour text that inherits its colour. Check which role the element reads, and measure contrast on the fills behind it.
- Check every change in light and dark.
