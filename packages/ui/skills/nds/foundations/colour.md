# Colour

Colour stairs, surfaces, hue scopes, and intents.

Import `role` from `@nyte-ai/ui/styles/vars.stylex`, and `surfaceTheme` and `intent` from `@nyte-ai/ui/surface-theme`.

## Content

| Role | Light | Dark |
| --- | --- | --- |
| `role.contentPrimary` | `#2c2c2b` | `#f0efed` |
| `role.contentSecondary` | `#494846` | `#bcbab6` |
| `role.contentTertiary` | `#66635e` | `#a19e99` |
| `role.contentQuaternary` | `#83807b` | `#7d7a75` |
| `role.contentDisabled` | `#bcbab6` | `#5f5e59` |
| `role.contentAccent` | `#5f5e59` | `#adaaa5` |
| `role.contentOnInteractiveStrong` | `#ffffff` | `#ffffff` |
| `role.contentOnControl` | `#ffffff` | `#ffffff` |

## Fill

| Role | Light | Dark |
| --- | --- | --- |
| `role.fillPrimary` | `#1b150030` | `#fffff022` |
| `role.fillSecondary` | `#2b1c0012` | `#fffff315` |
| `role.fillTertiary` | `#3b14000d` | `#ffffff0f` |

## Stroke

| Role | Light | Dark |
| --- | --- | --- |
| `role.strokePrimary` | `#5f5e59` | `#8e8b86` |
| `role.strokeSecondary` | `#1b150030` | `#fffaf135` |
| `role.strokeTertiary` | `#1b12001c` | `#fffff022` |
| `role.strokeQuaternary` | `#2b1c0012` | `#fffff315` |
| `role.strokeAccent` | `#8e8b86` | `#8e8b86` |

## Surface

| Role | Light | Dark |
| --- | --- | --- |
| `role.bgBase` | `#ffffff` | `#1b1b1b` |
| `role.bgChrome` | `#fbfbfa` | `#191919` |
| `role.bgMuted` | `#f9f8f7` | `#202020` |
| `role.bgElevated` | `#ffffff` | `#202020` |
| `role.bgMutedTranslucent` | `#40200008` | `#ffffff08` |
| `role.bgScrim` | `#00000066` | `#00000099` |
| `role.bgScrimTranslucent` | `#1b150030` | `#fffceb4e` |

## Material

| Role | Light | Dark |
| --- | --- | --- |
| `role.windowWash` | `#ffffff29` | `#0000006b` |
| `role.sidebarMaterial` | `#fbfbfa6b` | `#1919195c` |
| `role.surfaceMaterial` | `#ffffffd6` | `#1b1b1bb8` |
| `role.popupMaterial` | `#ffffff` | `#202020` |

## Action

| Role | Light | Dark |
| --- | --- | --- |
| `role.bgInteractiveStrong` | `#2c2c2b` | `#5f5e59` |
| `role.buttonFill` | `#6b6864` | `#6b6864` |
| `role.buttonFillHover` | `#64615c` | `#64615c` |
| `role.buttonFillPressed` | `#5a5752` | `#5a5752` |

## Control

| Role | Light | Dark |
| --- | --- | --- |
| `role.bgControl` | `#8e8b86` | `#5f5e59` |
| `role.bgControlHover` | `#84817d` | `#666560` |
| `role.bgControlPressed` | `#777470` | `#6f6e69` |
| `role.bgControlSelected` | `#2c2c2b` | `#5f5e59` |
| `role.bgControlSelectedHover` | `#282827` | `#666560` |
| `role.bgControlSelectedPressed` | `#232322` | `#6f6e69` |

## Data

| Role | Light | Dark |
| --- | --- | --- |
| `role.chartSeries` | `#7d7a75` | `#7d7a75` |

## Utility

| Role | Light | Dark |
| --- | --- | --- |
| `role.scrollbarThumb` | `#a19e9980` | `#7d7a7580` |
| `role.conversationUserShellBg` | `#fbfbfa99` | `#19191999` |

## Hues

Each hue scopes the colour roles of what's inside it, such as `surfaceTheme.blue`: `gray`, `brown`, `orange`, `yellow`, `green`, `blue`, `purple`, `pink`, `red`, `teal`.

## Intents

| Intent | Hue | Light ink | Dark ink |
| --- | --- | --- | --- |
| `intent.primary` | blue, or the accent the app sets | `#2b4a6d` | `#a0c0e4` |
| `intent.success` | green | `#065830` | `#9acca9` |
| `intent.warning` | yellow | `#714410` | `#ffb95d` |
| `intent.danger` | red | `#7c2527` | `#f0a5a0` |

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
