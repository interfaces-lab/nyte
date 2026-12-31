# StyleX in Nyte

## Where an override belongs

1. For a component variant or state, use its public props. For layout, use `xstyle` as NDS describes.
2. Inside `packages/ui`, compose presets, defaults, variants and caller overrides in `props()`. Later arguments win for the same property. Use `mergeStyleProps` from `src/style.ts` to preserve caller `className`, `style` and supported Base UI state callbacks. See `buttonStyle` in `src/button.tsx`.
3. For a shared theme change, override public `--nyte-*` properties on the root or subtree. Use `props(surfaceTheme.blue, styles.panel)` for a local hue. Let `color-scheme` select light and dark values.

## Cascade

When multiple classes survive `props()`, the browser resolves their declarations. Keep this order before imports in root CSS and before styles load in desktop HTML.

```css
@layer properties, reset, theme, base, nyte-ui, nyte-theme, nyte-app, components, utilities;
```

`packages/ui/stylex.mjs` assigns rules by source file. For normal declarations on the same element, later layers win even over more specific selectors in earlier layers. The order of names in `className` has no effect.

| Layer | Source |
| --- | --- |
| `nyte-ui` | Component defaults and other StyleX rules in `packages/ui/src` |
| `nyte-theme` | Only `packages/ui/src/styles/{theme,tokens,roles}.stylex.ts` |
| `nyte-app` | StyleX outside that source tree, including desktop theme files |
| `components`, `utilities` | App CSS in these layers, including Tailwind utilities |

Unlayered normal CSS wins over all these layers. Check the winning layer before increasing specificity. An app `outline*` or `borderImage` can replace a UI hairline's forced-colors edge. Keep resets in `base` and defaults in the component.

## Authoring StyleX

- Take line heights from `text` presets or `type.leading*`. Inside `create()`, read only `defineVars`, `defineConsts` and `defineMarker` handles from imported `.stylex` modules.
- Use `[media.hover]` from `@nyte-ai/ui/styles/schema.stylex` for hover conditions. Write pseudo-class keys like `":focus-visible"` literally. The plugin rejects pseudo-classes in `defineConsts` because StyleX only orders shared condition keys correctly for at-rules.
- For app content inside a marked UI control, import `controlRoot` from `@nyte-ai/ui/styles/control.stylex` and use `[when.ancestor("[data-pressed]", controlRoot)]`. See `apps/desktop/src/renderer/shared/change-stats.tsx`. The plugin shares constants and matches UI markers across the `nyte` and `x` class prefixes. Never target generated classes.
- Conditional and unconditional custom properties share the source file's layer. Use `default: null` to leave a property unset outside the condition, for example to inherit a parent value. Supply a default when the component owns the resting value.
- To forward only the variables of a dynamic style, use `props(styles.size(value)).style`, because StyleX generates the keys.
- Use CSS borders for control outlines such as slider thumbs and checkboxes, native outlines for focus and forced colors, and borders in renderers without box-shadow support.

## Materials

Glass and Classic share one set of surface colors. `preferences.reduceTransparency`, Reduce Transparency and Increase Contrast each set `--nyte-reduce-transparency: 1`, which makes material roles opaque. Use `surfaceRecessedMaterial` for unfocused panes.

## Tokens and themes

- Add a token for a reused design decision. Define its `--nyte-*` value in the matching `defineVars` group and expose a `defineConsts` handle in `vars.stylex.ts` or `schema.stylex.ts`. Keep `light-dark()` in token files. Run `pnpm --dir packages/ui sync:tokens` and `pnpm --dir packages/ui sync:skill`.
- `createTheme` redeclares every variable in its group and shadows ancestor overrides. Group only variables that themes actually override (`roles` is the intentional exception). Keep runtime variables written to `<html>` (such as chat width) out of themed groups.

## Loading styles

- **Desktop, web and canvas** use `nyte-source` and the matching plugin from `@nyte-ai/ui/stylex`. Only precompiled consumers import `@nyte-ai/ui/ui.css`. See `packages/ui/README.md`.
- **Tailwind 4** uses the same layer order. Import `tailwindcss`, then `@nyte-ai/ui/styles/tailwind.css`, so `text-foreground` reads `--nyte-content-primary`. See `apps/web/src/styles/global.css`.
- **Compiler changes** need a fresh dev server. `node packages/ui/scripts/build-stylex.mjs` builds the pinned Rust addon after install. The plugin uses Babel when the addon is absent or a Babel config is supplied. Run `node --test packages/ui/test/stylex.test.mjs` with Playwright Chromium to check build isolation, tokens, markers and override order.

## What StyleX supports

`pnpm --dir packages/ui sync:stylex` probes Babel. Verify compiler differences through the Nyte plugin.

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
