---
name: nyte-styles
description: >
  StyleX authoring in Nyte's codebase: `@nyte-ai/ui` custom properties, materials, tokens and
  themes, and what the StyleX compiler supports. Use before writing `create()`, tokens, themes or
  `base.css` in `packages/` or `apps/`.
paths:
  - "packages/*/src/**/*.{ts,tsx}"
  - "apps/*/src/**/*.{ts,tsx}"
contains: "@stylexjs/stylex"
---

# Nyte styles

The `nds` skill (`packages/ui/skills/nds/SKILL.md`) holds the general StyleX rules (argument order, `xstyle`, hairlines, elevation), and its `foundations/` the token tables. This file adds how to author StyleX in this repository.

Take every visual value from a token, and line heights from `text` presets or `type.leading*`. Add a token only for a design decision that is reused. Lint (`nyte-design/*`) enforces this and its messages state the fix; it also blocks `light-dark()` outside token files, `!important`, and non-token imports (`defineVars`, `defineConsts`, `defineMarker`) from `.stylex` modules.

## Authoring `@nyte-ai/ui`

- Give conditional UI custom properties `default: null` (`{ default: null, ":not(<state>)": value }`): unconditional custom properties emit outside cascade layers, whereas conditional ones emit inside the layer.
- Pass dynamic styles through `props(fn(value)).style`, never raw custom property names (StyleX hashes variable keys).
- Use real CSS borders (not hairlines) for control outlines (slider thumb, checkbox), focus/forced-colors outlines, and renderers without box-shadow support (such as OG image generation).
- StyleX merges per property with the UI layer below the app layer, so an app style setting `borderImage` or `outline*` will override a hairline's forced-colors edge.

## Materials

Glass and Classic are one toggle, not two themes. `--nyte-reduce-transparency: 1` (set by `preferences.reduceTransparency`, Reduce Transparency or Increase Contrast) turns every material role opaque. `surfaceRecessedMaterial` is for unfocused panes. Never add a second set of surface colors.

## Tokens and themes

- Place new tokens in the matching `defineVars` group with a handle in `vars` or `schema`, then run `pnpm --dir packages/ui sync:tokens` and `pnpm --dir packages/ui sync:skill`.
- `createTheme` redeclares every variable in its group and shadows ancestor overrides. Group only variables that themes actually override (`roles` is the intentional exception). Keep runtime variables written to `<html>` (such as chat width) out of themed groups.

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
