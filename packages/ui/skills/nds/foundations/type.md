# Type

The type scale, weights and font families.

Import `text` from `@nyte-ai/ui/styles/text.stylex` and `type` from `@nyte-ai/ui/styles/vars.stylex`.

## Text

Body, prose and code text styles.

### Sizes

| Token | Size | Line height |
| --- | --- | --- |
| `text.base` | 13px | 18px |
| `text.prose` | 13px | 20px |
| `text.lg` | 15px | 24px |
| `text.code` | 12px | 18px |

### Weights

| Token | Weight |
| --- | --- |
| `type.weightRegular` | 400 |
| `type.weightMedium` | 500 |
| `type.weightSemibold` | 600 |

## Headings

Display sizes for page titles, stats and canvas headings.

### Sizes

| Token | Size | Line height |
| --- | --- | --- |
| `text.xl` | 19px | 24px |
| `text["2xl"]` | 24px | 32px |
| `text["3xl"]` | 28px | 34px |

## Caption

Small text for metadata, hints and labels.

### Sizes

| Token | Size | Line height |
| --- | --- | --- |
| `text.xs` | 11px | 14px |
| `text.sm` | 12px | 16px |

## Font families

Interface and code font families.

### Inter

`type.uiFontInter`, the interface font, in every weight.

### JetBrains Mono

`type.codeFontJetbrainsMono`, for code when the app ships the font.

### System monospace

`type.codeFontSystem`, the system's monospace font and the default for code.

## Presets only

Apps set type only with a `text.*` preset or `<Text size>`, and weight with `type.weight*`. Outside `packages/ui`, never write `fontSize`, `lineHeight` or `letterSpacing`: a preset holds size, line height and letter spacing as one decision. In Nyte, the `nyte-design/text-preset` lint rule rejects them.

- Pass the preset before the component's own styles, which add colour, weight or font family: `props(text.sm, styles.label)`, or `xstyle={[text.sm, styles.label]}` on an NDS component.
- Use `text.code` for code: it sets the code font with the code size.
- Three presets pair one step's size with another step's line height: `text.baseCompact` (base size, sm line height), `text.xsRelaxed` (xs size, sm line height) and `text.smRelaxed` (sm size, base line height).
- When no preset fits, use the closest one. Add a preset to `text.stylex.ts` only when three or more places need the same pair.
