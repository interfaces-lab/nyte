---
name: nyte-styles
description: >
  How Nyte's own code writes StyleX: what lint checks, how `@nyte-ai/ui` authors custom
  properties, materials and themes, and what StyleX supports. Load it with the NDS skill
  (`packages/ui/skills/nds/SKILL.md`), which has the general styling rules and the tokens, before
  writing StyleX `create()`, tokens, themes, or `base.css` in `packages/` or `apps/`. Not for
  marketing site visual direction.
paths:
  - "packages/*/src/**/*.{ts,tsx}"
  - "apps/*/src/**/*.{ts,tsx}"
contains: "@stylexjs/stylex"
---

# Nyte styles

Read visual values from tokens; add a token only for a new reusable decision. Lint (`nyte-design/*`) rejects literal colours, off-scale space and sizes, raw weights, `light-dark()` outside tokens, faded ink, `contentDisabled` off a disabled state, `!important`, a hand-written backdrop blur, and an import from a `.stylex` module that isn't a `defineVars`, `defineConsts` or `defineMarker` handle. Its messages name what to use instead. Take line heights from the `text` presets or `type.leading*`.

The NDS skill at `packages/ui/skills/nds/SKILL.md` has the general rules for styling with NDS: style order, `xstyle`, hairlines and raised boxes. Its `foundations/` pages list the tokens, with the colour steps in `foundations/colour.md`. This file adds what holds for code inside this repo. What StyleX supports, `stylex.when.*` markers included, is at the end.

## Writing `@nyte-ai/ui`

- Give a conditional ui custom property no default (`{ default: null, ":not(<state>)": value }`): unconditional custom properties compile outside cascade layers, while conditional ones land inside a layer.
- Preview dynamic styles through `props(fn(value)).style`, never a raw custom property name (StyleX rewrites keys).
- A real border, not a hairline, is right for a control's own outline (slider thumb, checkbox), a focus or forced-colours outline, and a renderer without box shadows, such as the OG cards.
- StyleX merges per property with ui's layer below app's, so a hairline's forced-colours edge (`borderImage`, `outline*`) loses to an app style that sets the same property.

## Materials

**Glass and Classic are one switch, never two themes.** Glass uses `windowWash`, `sidebarMaterial`, `surfaceMaterial` and `popupMaterial`. Classic sets `--nyte-reduce-transparency: 1` (from `preferences.reduceTransparency`, Reduce Transparency or Increase Contrast), which turns each material opaque (`bgChrome`, `bgBase`, `bgElevated`). Never add a second set of surface colours.

## Tokens and themes

- Put new values in the right `defineVars` group with a handle in `vars` or `schema`. Run `pnpm --dir packages/ui sync:tokens` and `sync:skill` after.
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
