# Colour

Color scales, surfaces, hue scopes, and intents.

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
| `role.bgChrome` | `#f0efed` | `#151515` |
| `role.bgMuted` | `#f9f8f7` | `#202020` |
| `role.bgElevated` | `#ffffff` | `#202020` |
| `role.bgMutedTranslucent` | `#40200008` | `#ffffff08` |
| `role.bgScrim` | `#00000066` | `#00000099` |
| `role.bgScrimTranslucent` | `#1b150030` | `#fffceb4e` |

## Material

| Role | Light | Dark |
| --- | --- | --- |
| `role.windowWash` | `#ffffff29` | `#0000006b` |
| `role.sidebarMaterial` | `#f0efeda3` | `#151515a3` |
| `role.surfaceMaterial` | `#ffffffd6` | `#1b1b1bd6` |
| `role.surfaceRecessedMaterial` | `#f9f8f7d6` | `#181818d6` |
| `role.popupMaterial` | `#ffffffcc` | `#202020cc` |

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
