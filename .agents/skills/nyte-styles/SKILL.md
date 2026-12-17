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

Read visual values from tokens; add a token only for a new reusable decision. Lint (`nyte-design/*`) rejects literal colours, off-scale space and sizes, raw weights, `light-dark()` outside tokens, faded ink, `contentDisabled` off a disabled state, `!important`, a hand-written backdrop blur, and an import from a `.stylex` module that isn't a `defineVars`, `defineConsts` or `defineMarker` handle. Its messages name what to use instead. Take line heights from the `text` presets or `type.leading*`. What StyleX supports, `stylex.when.*` markers included, is at the end of this skill.

## Composition and cascade

- Later styles win, so pass `text.*` first and the box's own style after it: `props(text.sm, styles.label)`. Pass `hairline.*` beside the box's style: `props(styles.bar, hairline.blockEnd)`.
- Give a conditional ui custom property no default (`{ default: null, ":not(<state>)": value }`): unconditional custom properties compile outside cascade layers, while conditional ones land inside a layer.
- Numeric `defineConsts` values compile to strings in production exports. Wrap in `Number()` for JS math or use CSS `calc()`.
- Preview dynamic styles through `props(fn(value)).style`, never a raw custom property name (StyleX rewrites keys).

## Materials and hairlines

- **Glass and Classic are one switch, never two themes.** Glass uses `windowWash`, `sidebarMaterial`, `surfaceMaterial` and `popupMaterial`. Classic sets `--nyte-reduce-transparency: 1` (from `preferences.reduceTransparency`, Reduce Transparency or Increase Contrast), which turns each material opaque (`bgChrome`, `bgBase`, `bgElevated`). Never add a second set of surface colours.
- **Draw a dividing edge with `hairline.*`** (`tableCell`, `blockEnd`, `controlRing`, `ring`). It takes no layout space, so nothing needs compensating padding, and it draws its own forced-colours edge. Use an `*After` variant when a child paints over the box. A real border is right for a control's own outline (slider thumb, checkbox), a focus or forced-colours outline, and a renderer without box shadows, such as the OG cards.
- **One hairline style per box.** Don't combine a hairline with `boxShadow`, an edge style with `borderImage`, or `ring` with `outline*`: forced-colours edges use them, and StyleX merges per property with ui's layer below app's.
- Put a raised box's shadow in `--nyte-hairline-elevation` (registered non-inherited in `hairline.css`).
- `ringAfter`, `floatingRing`, `controlRing`, `startsAfter`, `endsAfter`, `inlineStartAfter` and `pressedRing` draw on `::after` and need a positioned box.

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
- `createTheme` re-declares every var in its group and masks ancestor values. Group only the vars a theme changes (`roles` is the intentional exception). Keep runtime vars written on `<html>`, such as chat width, out of themed groups.
- Verify visible changes in both light and dark mode.

## What StyleX supports

`pnpm --dir packages/ui sync:stylex` writes this block from probes; `check:stylex` fails when it is stale.

<!-- STYLEX-CAPS:START -->

StyleX v0.19.2. Use CSS-native solutions. Don't build JS workarounds for supported features.

| Group | Works | Doesn't work |
| --- | --- | --- |
| `AT-RULES` | `@media`, `(hover: hover)`, `(prefers-reduced-motion)`, `(prefers-color-scheme)`, `(scripting)`, `@supports`, `@container`, `@container (+named)`, `@starting-style`, `@starting-style (transform)`, `@scope` | `@layer`, `@property (explicit)`: compiles but invalid CSS output |
| `PSEUDO-CLS` | `:hover`, `:focus`, `:focus-visible`, `:focus-within`, `:active`, `:disabled`, `:first-child`, `:last-child`, `:nth-child()`, `:where()`, `:is()`, `:has()`, `:not()`, `:placeholder-shown`, `:checked`, `:empty`, `:modal`, `:user-valid`, `:user-invalid` | None |
| `PSEUDO-EL` | `::before`, `::after`, `::placeholder`, `::selection`, `::backdrop`, `::marker`, `::file-selector-button`, `::view-transition-old/new` | None |
| `COMPOUND` | `::backdrop+condition`, `RTL :is([dir="rtl"] *)`, `nested @media+pseudo` | None |
| `VALUES` | `var()`, `calc()`, `clamp()`, `round()`, `round(up, …)`, `light-dark()`, `color-mix()`, `container-type`, `container-name`, `color-scheme`, `accent-color`, `textWrap:balance`, `textWrap:pretty`, `fieldSizing:content`, `interpolateSize:allow-keywords` | None |
| `ANIM` | `transition shorthand`, `transition longhands`, `transitionBehavior:allow-discrete`, `animation longhands`, `stylex.keyframes`, `stylex.viewTransitionClass()` | `animation shorthand`: rejected: animation is not supported |
| `WHEN (stylex.when.*)` | `ancestor(':hover')`, `ancestor(':focus-within')`, `ancestor(':active')`, `ancestor(':disabled')`, `ancestor('[data-attr]')`, `ancestor(…)+@media`, `descendant(':hover')`, `siblingBefore(':checked')`, `siblingAfter(':checked')`, `anySibling(':hover')`, `defineMarker() scoped ancestor` | None |
| `NESTING` | None | `CSS nesting with &`: rejected: Invalid pseudo or at-rule |
| `API` | `stylex.firstThatWorks()`, `stylex.positionTry()`, `stylex.types.color()`, `stylex.types.length()`, `stylex.defineConsts()` | None |
| `DYNAMIC` | `functions in stylex.create` | None |
| `VARS` | `stylex.defineVars`, `stylex.createTheme (require .stylex.ts files)` | None |
| `ANCHOR` | `anchorName`, `positionAnchor`, `anchor()` | None |
| `LAYOUT` | `grid`, `flex+gap`, `aspect-ratio`, `overscrollBehavior`, `scrollbarGutter`, `scrollbarWidth`, `scrollbarColor`, `logical props` | None |

- Hover on touch: guard it with `@media (hover: hover)`.
- Dialog or popover entry: `@starting-style` with `transitionBehavior: allow-discrete`, not `useState` plus `requestAnimationFrame`.
- Parent state that styles a child: `stylex.when.ancestor(':hover', marker)` with a `stylex.defineMarker()` exported from a StyleX module, not CSS nesting. The ancestor must pass `marker` to its `stylex.props()` call. Prefer a component-scoped `defineMarker()` over `defaultMarker()`, which leaks state from outer containers.
- Responsive to a container: `@container`, not `ResizeObserver`.
- Zebra striping: `:nth-child(even)`, not `index % 2` in JS.
- CSS fallback values: `stylex.firstThatWorks()`, not a manual fallback.
- Runtime values: `stylex.create({ s: (value) => ({ prop: value }) })`, not inline styles.
- Conditional styles: `stylex.props(condition && styles.x)`, not class name toggling.

Verify with `pnpm --dir packages/ui check:stylex`.

<!-- STYLEX-CAPS:END -->
