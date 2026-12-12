---
name: nyte-styles
description: >
  Nyte's StyleX token system, cascade layers, Glass/Classic materials, hairlines, and colour
  stairs. Load before writing StyleX `create()`, tokens, themes, or `base.css` in `packages/` or
  `apps/`. Not for marketing site visual direction.
paths:
  - "packages/*/src/**/*.{ts,tsx}"
  - "apps/*/src/**/*.{ts,tsx}"
contains: "@stylexjs/stylex"
---

# Nyte styles

Read visual values from tokens; add a token only for a new reusable decision. Typography line-heights, `stylex.when.*` markers, and supported StyleX features live in `packages/ui/AGENTS.md`.

## Composition and cascade

- Compose `text.*` first: `props(text.sm, styles.label)`. Pass `hairline.*` beside the box's own style: `props(styles.bar, hairline.blockEnd)`.
- Use `!important` only for `[hidden]` and the iOS 16px input floor (`!important` in `base` beats every other layer).
- Give a conditional ui custom property no default (`{ default: null, ":not(<state>)": value }`): unconditional custom properties compile outside cascade layers, while conditional ones land inside a layer.
- Numeric `defineConsts` values compile to strings in production exports. Wrap in `Number()` for JS math or use CSS `calc()`.
- Preview dynamic styles through `props(fn(value)).style`, never a raw custom property name (StyleX rewrites keys).

## Materials and hairlines

- **Glass and Classic are one switch, never two themes.** Glass uses `windowWash`, `sidebarMaterial`, `surfaceMaterial`, and `popupMaterial`. Classic sets `--nyte-reduce-transparency: 1` (from `preferences.reduceTransparency`, Reduce Transparency, or Increase Contrast), resolving each material to `bgChrome`, `bgBase`, `bgElevated`. Never add a second set of surface colours or a custom blur.
- **Draw 1px edges with `hairline.*`** (`tableCell`, `controlRing`, `ringAfter`), never 1px borders or compensating padding.
- **One hairline style per box.** Do not combine a hairline with `boxShadow`, an edge style with `borderImage`, or `ring` with `outline*` (forced-colors edges use them, and StyleX merges per property with ui's layer below app's).
- Put a raised box's shadow in `--nyte-hairline-elevation` (registered non-inherited in `base.css`).
- `ringAfter`, `controlRing`, `startsAfter`, `endsAfter`, `inlineStartAfter`, and `pressedRing` draw on `::after` and require a positioned box.

## Colour stairs

| Step | Use |
| --- | --- |
| `contentPrimary` | Body text and values |
| `contentSecondary` | Labels, nav, tool rows |
| `contentTertiary` | Metadata, hints, placeholders |
| `contentQuaternary` | Separators, idle glyphs (never text). Chevrons are `contentTertiary`, as in the Paper design |
| `contentDisabled` | Disabled controls only |

- Icons take their label's step; only decoration drops to `contentQuaternary`.
- **Fills (translucent):** `fillTertiary` (hover, resting chip) -> `fillSecondary` (selected, open, pressed ghost) -> `fillPrimary` (pressed, strong active). Hover steps up one; pressed/open steps up two.
- **Strokes:** `strokePrimary` (opaque >=3:1 control boundary), `strokeSecondary` (strong/hover), `strokeTertiary` (default border), `strokeQuaternary` (hairline divider).
- **Accents:** `contentAccent`, `strokeAccent`. Use `intent.danger` for errors (`surfaceTheme.red` is decorative). A danger scope does not recolour an inherited `color`; check which role the element reads. Measure contrast on the composited fill stack.

## Tokens and themes

- Put new values in the right `defineVars` group with a handle in `vars` or `schema`.
- `createTheme` re-declares every var in its group and masks ancestor values. Group only the vars a theme changes (`roles` is the intentional exception). Keep runtime vars written on `<html>` (e.g., chat width) out of themed groups.
- Verify visible changes in both light and dark mode.
